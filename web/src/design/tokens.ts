import css from '../styles/tokens.css?raw';

export type TokenGroup = 'colour' | 'type' | 'spacing' | 'radius' | 'elevation' | 'motion';

export const TOKEN_GROUPS: { slug: TokenGroup; name: string; summary: string }[] = [
  { slug: 'colour', name: 'Colour', summary: 'Semantic colours per theme, hues, area marks, status, charts, code, state layers and focus' },
  { slug: 'type', name: 'Type', summary: 'Fonts, the Apple size scale, the step ladder, line heights and type roles' },
  { slug: 'spacing', name: 'Spacing and size', summary: 'The 2px spacing unit, control sizes, icons, layout widths, avatars and toast offset' },
  { slug: 'radius', name: 'Radius', summary: 'The shape scale from fields to sheets' },
  { slug: 'elevation', name: 'Elevation', summary: 'Levels 0 to 3, shadows and the stacking order' },
  { slug: 'motion', name: 'Motion', summary: 'Durations, easing and pulses' },
];

// First match wins; anything else is a colour or state role.
const RULES: [TokenGroup, RegExp][] = [
  ['radius', /^--(radius|r-)/],
  ['motion', /^--(dur|ease|motion-|pulse|curve$|t-)/],
  ['elevation', /^--(elev-|shadow-|z-)/],
  ['type', /^--(text-|fs-|type-|lh|line-|font|mono$|tracking|code-fs|row-title$|row-meta$)/],
  ['spacing', /^--(space-|h-|w-trail$|sp-|size-|control-|icon|avatar-|page-w|column-w|field-w|toast-offset|md-|list-pad|row-h|row-state-w|activitybar-w|sidebar-w)/],
];

export const groupOf = (name: string): TokenGroup => RULES.find(([, re]) => re.test(name))?.[0] ?? 'colour';

// Token names in the order tokens.css first defines them, comments dropped.
export function parseTokens(source: string): string[] {
  const names = [...source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]);
  return [...new Set(names)];
}

export const tokensIn = (group: TokenGroup, source = css) => parseTokens(source).filter((n) => groupOf(n) === group);

export const liveValue = (name: string) => (typeof getComputedStyle === 'function' && typeof document !== 'undefined' && typeof Element !== 'undefined' && document.documentElement instanceof Element ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '');
