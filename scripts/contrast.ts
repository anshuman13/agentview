// The colour rules of shared/design/colours.json: contrast (WCAG) for its pairs, and how far apart the colours that
// carry a meaning are (OKLab x100), also as people with red-green colour blindness see them (Machado 2009).
export type Theme = 'dark' | 'light';
export type App = 'desktop' | 'phone';
// One value, or one per app where the two still differ. #rrggbb, or #rrggbbaa.
type Value = string | Record<App, string>;
export type Role = { [app in App]?: string[] } & Record<Theme, Value>;
export interface Source {
  roles: Record<string, Role>;
  // `on` is a role ("page"), a see-through role on another ("selected over page") or a wash ("own 16% over card",
  // where own is the text's colour).
  contrast: { name: string; min: number; text: string[]; on: string[] }[];
  apart: { roles: string[]; min: number; colourBlindMin: number };
}

export const THEMES: Theme[] = ['dark', 'light'];
export const APPS: App[] = ['desktop', 'phone'];

type Vec = [number, number, number];
const CHANNELS = [0, 1, 2] as const;
const each = (f: (i: 0 | 1 | 2) => number): Vec => [f(0), f(1), f(2)];
const bytes = (hex: string) => each((i) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16));
const alpha = (hex: string) => (hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1);
const times = (m: readonly Vec[], v: Vec) => each((i) => CHANNELS.reduce<number>((sum, j) => sum + m[i][j] * v[j], 0));

function linear(hex: string): Vec {
  const v = bytes(hex);
  return each((i) => {
    const x = v[i] / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
}

export function ratio(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, b] = linear(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// `top` at `amount` over the opaque `base`.
export function blend(top: string, amount: number, base: string): string {
  const [t, b] = [bytes(top), bytes(base)];
  const mixed = each((i) => Math.round(t[i] * amount + b[i] * (1 - amount)));
  return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const VISION: Record<string, Vec[]> = {
  '': [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};
const TO_LMS: Vec[] = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const TO_LAB: Vec[] = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];

export function distance(a: string, b: string, vision = ''): number {
  const lab = (hex: string) => {
    const seen = times(VISION[vision], linear(hex)).map((v) => Math.min(1, Math.max(0, v))) as Vec;
    return times(TO_LAB, times(TO_LMS, seen).map(Math.cbrt) as Vec);
  };
  const [x, y] = [lab(a), lab(b)];
  return 100 * Math.hypot(...each((i) => x[i] - y[i]));
}

export const hexOf = (role: Role, app: App, theme: Theme): string => {
  const v = role[theme];
  return typeof v === 'string' ? v : v[app];
};

// The colour of a role in one app, or null when that app has no such role. A name that no role has is a mistake.
function colour(src: Source, name: string, app: App, theme: Theme): string | null {
  const role = src.roles[name];
  if (!role) throw new Error(`no colour role "${name}"`);
  return role[app] ? hexOf(role, app, theme) : null;
}

function surface(src: Source, on: string, text: string, app: App, theme: Theme): string | null {
  const m = /^(\w+)(?: (\d+)%)?(?: over (\w+))?$/.exec(on);
  if (!m) throw new Error(`cannot read the surface "${on}"`);
  const [, name, percent, base] = m;
  const top = colour(src, name === 'own' ? text : name, app, theme);
  const under = base ? colour(src, base, app, theme) : null;
  if (!top || (base && !under)) return null;
  const amount = percent ? Number(percent) / 100 : alpha(top);
  if (amount === 1) return top;
  if (!under) throw new Error(`"${on}" is see-through: say what it is over`);
  return blend(top, amount, under);
}

// Two decimals, rounded down, so 4.499 never reads as 4.5.
const short = (n: number) => Math.floor(n * 100) / 100;

const pairs = (src: Source) =>
  src.contrast.flatMap(({ min, text, on }) => text.flatMap((t) => on.map((s) => ({ min, text: t, on: s }))));

// What the rules measure in one app and theme. A pair with a role this app does not have is left out.
const contrasts = (src: Source, app: App, theme: Theme) =>
  pairs(src).flatMap(({ min, text, on }) => {
    const [fg, bg] = [colour(src, text, app, theme), surface(src, on, text, app, theme)];
    return fg && bg ? [{ name: `${text} on ${on}`, min, got: ratio(fg, bg) }] : [];
  });

const distances = (src: Source, app: App, theme: Theme) => {
  const { roles, min, colourBlindMin } = src.apart;
  const both = roles.flatMap((a, i) => roles.slice(i + 1).map((b) => [a, b]));
  return both.flatMap(([a, b]) => {
    const [x, y] = [colour(src, a, app, theme), colour(src, b, app, theme)];
    if (!x || !y) return [];
    return Object.keys(VISION).map((vision) => ({
      name: `${a} and ${b}${vision && `, ${vision}`}`,
      min: vision ? colourBlindMin : min,
      got: distance(x, y, vision),
    }));
  });
};

// Every pair below its minimum with what it reaches, by theme and app.
export function failures(src: Source): Record<string, number> {
  const all = THEMES.flatMap((theme) =>
    APPS.flatMap((app) =>
      [...contrasts(src, app, theme), ...distances(src, app, theme)].map((m) => ({ ...m, where: `${theme} ${app}` })),
    ),
  );
  for (const { name, text, on } of src.contrast)
    for (const t of text)
      if (!on.some((s) => all.some((m) => m.name === `${t} on ${s}`)))
        throw new Error(`"${name}" checks nothing for "${t}": no app has it with one of those surfaces`);
  return Object.fromEntries(all.filter((m) => m.got < m.min).map((m) => [`${m.where}: ${m.name}`, short(m.got)]));
}
