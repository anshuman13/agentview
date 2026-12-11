export type Rgba = { r: number; g: number; b: number; a: number };
export type FoundColor = { from: number; to: number; value: string };

type Parsed = { fn: string; parts: string[]; alpha: string | null; comma: boolean };

const COLOR_RE = /(?<![\w&#-])#[0-9a-fA-F]{3,8}(?![\w-])|(?<![\w-])(?:rgba?|hsla?|oklch)\([^()]*\)/gi;

function args(value: string): Parsed | null {
  const m = /^([a-z]+)\(\s*([^()]*?)\s*\)$/i.exec(value);
  if (!m) return null;
  const inner = m[2];
  const comma = inner.includes(',');
  let parts: string[];
  let alpha: string | null = null;
  if (comma) {
    parts = inner.split(',').map((p) => p.trim());
    if (parts.length === 4) alpha = parts.pop() ?? null;
  } else {
    const [main, a, extra] = inner.split('/');
    if (extra !== undefined) return null;
    parts = main.trim().split(/\s+/);
    alpha = a === undefined ? null : a.trim();
  }
  return parts.length === 3 && parts.every(Boolean) ? { fn: m[1].toLowerCase(), parts, alpha, comma } : null;
}

// A number, or a percentage as a fraction of `full`; null when it is not one or falls outside 0..max.
function num(s: string, full: number, max = full): number | null {
  const m = /^(-?\d*\.?\d+)(%|deg)?$/.exec(s);
  if (!m) return null;
  const n = m[2] === '%' ? (Number(m[1]) / 100) * full : Number(m[1]);
  return n < 0 || n > max ? null : n;
}

const hue = (s: string) => {
  const m = /^(-?\d*\.?\d+)(deg)?$/.exec(s);
  return m ? ((Number(m[1]) % 360) + 360) % 360 : null;
};

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function oklchToRgb(L: number, C: number, H: number): [number, number, number] {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((c) => Math.min(1, Math.max(0, fromLinear(c))) * 255) as [number, number, number];
}

function rgbToOklch(r: number, g: number, b: number): [number, number, number] {
  const [R, G, B] = [r, g, b].map((c) => toLinear(c / 255));
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(a, bb);
  return [L, C, C < 1e-4 ? 0 : ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360];
}

function parseHex(value: string): Rgba | null {
  const h = value.slice(1);
  if (!/^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(h)) return null;
  const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h;
  const [r, g, b, a = 255] = (full.match(/../g) ?? []).map((p) => Number.parseInt(p, 16));
  return { r, g, b, a: a / 255 };
}

const valid = (ns: (number | null)[]): ns is number[] => ns.every((n) => n !== null);

// The RGB channels of a color function's three parts; null when one is invalid.
function channels(p: Parsed): [number, number, number] | null {
  const [x, y, z] = p.parts;
  if (p.fn.startsWith('rgb')) {
    const rgb = p.parts.map((s) => num(s, 255));
    return valid(rgb) ? (rgb as [number, number, number]) : null;
  }
  if (p.fn.startsWith('hsl')) {
    const hsl = [hue(x), ...[y, z].map((v) => num(v.endsWith('%') ? v : `${v}%`, 1))];
    return valid(hsl) ? hslToRgb(hsl[0], hsl[1], hsl[2]) : null;
  }
  const lch = [num(x, 1), num(y, 0.4, Number.POSITIVE_INFINITY), hue(z)];
  return p.fn === 'oklch' && !p.comma && valid(lch) ? oklchToRgb(lch[0], lch[1], lch[2]) : null;
}

// A CSS color in hex, rgb(), hsl() or oklch() notation as RGBA (0-255, alpha 0-1); null when it is not a valid one.
export function parseColor(value: string): Rgba | null {
  if (value.startsWith('#')) return parseHex(value);
  const p = args(value);
  const a = !p || p.alpha === null ? 1 : num(p.alpha, 1);
  const rgb = p && a !== null ? channels(p) : null;
  return rgb && a !== null ? { r: rgb[0], g: rgb[1], b: rgb[2], a } : null;
}

// The valid colors in a piece of text.
export function findColors(text: string, offset = 0): FoundColor[] {
  const out: FoundColor[] = [];
  for (const m of text.matchAll(COLOR_RE))
    if (parseColor(m[0])) out.push({ from: offset + m.index, to: offset + m.index + m[0].length, value: m[0] });
  return out;
}

const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, '0');

// The color as #rrggbb, the value a native color input takes.
export const toHex = (c: Rgba) => `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;

const round = (n: number, digits: number) => String(Number(n.toFixed(digits)));

function formatHex(original: string, picked: string): string {
  const h = original.slice(1);
  const alpha = h.length === 4 ? h[3] + h[3] : h.length === 8 ? h.slice(6) : '';
  let out = picked.slice(1).toLowerCase() + alpha.toLowerCase();
  const pairs = out.match(/../g) ?? [];
  if (h.length <= 4 && pairs.every((p) => p[0] === p[1])) out = pairs.map((p) => p[0]).join('');
  return `#${/[A-F]/.test(h) ? out.toUpperCase() : out}`;
}

// The three parts of the color function `p` for an RGB color.
function partsOf(p: Parsed, r: number, g: number, b: number): string[] {
  if (p.fn.startsWith('rgb')) return [r, g, b].map(String);
  if (p.fn.startsWith('hsl')) {
    const [h, s, l] = rgbToHsl(r, g, b);
    return [round(h, 0), `${round(s * 100, 0)}%`, `${round(l * 100, 0)}%`];
  }
  const [L, C, H] = rgbToOklch(r, g, b);
  return [p.parts[0].endsWith('%') ? `${round(L * 100, 2)}%` : round(L, 3), round(C, 3), round(H, 2)];
}

// The picked #rrggbb written in the notation of `original`: hex length, case, comma or space syntax and alpha kept.
export function formatColor(original: string, picked: string): string {
  if (original.startsWith('#')) return formatHex(original, picked);
  const p = args(original);
  if (!p) return picked;
  const [r, g, b] = (picked.slice(1).match(/../g) ?? []).map((x) => Number.parseInt(x, 16));
  const parts = partsOf(p, r, g, b);
  const body = p.comma
    ? [...parts, ...(p.alpha === null ? [] : [p.alpha])].join(', ')
    : `${parts.join(' ')}${p.alpha === null ? '' : ` / ${p.alpha}`}`;
  return `${original.slice(0, p.fn.length)}(${body})`;
}
