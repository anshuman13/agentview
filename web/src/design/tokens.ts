import css from '../styles/tokens.css?raw';

export type TokenGroup = 'colour' | 'type' | 'spacing' | 'radius' | 'elevation' | 'motion';

export const TOKEN_GROUPS: { slug: TokenGroup; name: string; summary: string }[] = [
  { slug: 'colour', name: 'Colour', summary: 'Surfaces, list colours, text, status, hues, charts, code and focus' },
  { slug: 'type', name: 'Type', summary: 'Fonts, the four sizes and the reading size, line heights and tracking' },
  {
    slug: 'spacing',
    name: 'Spacing and size',
    summary: 'Space steps, row and control heights, icons and layout widths',
  },
  { slug: 'radius', name: 'Radius', summary: 'Control, menu and dialog radii, pill and round' },
  { slug: 'elevation', name: 'Elevation', summary: 'Overlay shadows, levels and the stacking order' },
  { slug: 'motion', name: 'Motion', summary: 'The curve, the quick and open durations, the hover delay and pulses' },
];

// First match wins; anything else is a colour or state role.
const RULES: [TokenGroup, RegExp][] = [
  ['radius', /^--r-/],
  ['motion', /^--(motion-|pulse|curve$|t-)/],
  ['elevation', /^--(elev-|shadow-|z-)/],
  ['type', /^--(text-|lh|line-|font|tracking|code-fs)/],
  [
    'spacing',
    /^--(space-|h-|w-trail$|icon|avatar-|page-w|column-w|board-col-w|field-w|toast-offset|md-|list-pad|row-h|row-state-w|activitybar-w|sidebar-w)/,
  ],
];

export const groupOf = (name: string): TokenGroup => RULES.find(([, re]) => re.test(name))?.[0] ?? 'colour';

// Token names in the order tokens.css first defines them, comments dropped.
export function parseTokens(source: string): string[] {
  const names = [...source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]);
  return [...new Set(names)];
}

export const tokensIn = (group: TokenGroup, source = css) => parseTokens(source).filter((n) => groupOf(n) === group);

export const liveValue = (name: string) =>
  typeof getComputedStyle === 'function' &&
  typeof document !== 'undefined' &&
  typeof Element !== 'undefined' &&
  document.documentElement instanceof Element
    ? getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    : '';
