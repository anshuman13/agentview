// The contrast rule (WCAG) of shared/design/colours.json. It checks the colours that are ours: one copied from n8n Werk
// stays as Werk has it.
export type Theme = 'dark' | 'light';
export type App = 'desktop' | 'phone';
// One value, or one per app where the two still differ. #rrggbb, or #rrggbbaa.
type Value = string | Record<App, string>;
export type Role = { [app in App]?: string[] } & { werk?: string } & Record<Theme, Value>;
export interface Source {
  roles: Record<string, Role>;
  // The looks of Tilework by the accent that sets them apart. Without one it is Tilework's own.
  looks: Record<string, { label: string } & Record<Theme, string | null>>;
  // `on` is a role ("page"), a see-through role on another ("selected over page") or a wash ("own 16% over card",
  // where own is the text's colour).
  contrast: { name: string; min: number; text: string[]; on: string[] }[];
}

export const THEMES: Theme[] = ['dark', 'light'];
export const APPS: App[] = ['desktop', 'phone'];

type Vec = [number, number, number];
const each = (f: (i: 0 | 1 | 2) => number): Vec => [f(0), f(1), f(2)];
const bytes = (hex: string) => each((i) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16));
const alpha = (hex: string) => (hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1);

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

const ours = (src: Source, text: string[]) => text.filter((t) => !src.roles[t]?.werk);

const pairs = (src: Source) =>
  src.contrast.flatMap(({ min, text, on }) => ours(src, text).flatMap((t) => on.map((s) => ({ min, text: t, on: s }))));

// What the rules measure in one app and theme. A pair with a role this app does not have is left out.
const contrasts = (src: Source, app: App, theme: Theme) =>
  pairs(src).flatMap(({ min, text, on }) => {
    const [fg, bg] = [colour(src, text, app, theme), surface(src, on, text, app, theme)];
    return fg && bg ? [{ name: `${text} on ${on}`, min, got: ratio(fg, bg) }] : [];
  });

// Every pair below its minimum with what it reaches, by theme and app.
export function failures(src: Source): Record<string, number> {
  const all = THEMES.flatMap((theme) =>
    APPS.flatMap((app) => contrasts(src, app, theme).map((m) => ({ ...m, where: `${theme} ${app}` }))),
  );
  for (const { name, text, on } of src.contrast)
    for (const t of ours(src, text))
      if (!on.some((s) => all.some((m) => m.name === `${t} on ${s}`)))
        throw new Error(`"${name}" checks nothing for "${t}": no app has it with one of those surfaces`);
  return Object.fromEntries(all.filter((m) => m.got < m.min).map((m) => [`${m.where}: ${m.name}`, short(m.got)]));
}
