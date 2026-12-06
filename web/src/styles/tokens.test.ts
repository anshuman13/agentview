import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The design language tokens (docs/design-system.md): scales, solid surfaces and list colours, motion.
const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  return start < 0 ? '' : css.slice(start, css.indexOf('\n}', start));
};
const vars = (body: string) =>
  Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

const root = vars(block(':root'));
const themes = {
  dark: vars(block(":root,\n:root[data-theme='dark']")),
  light: vars(block(":root[data-theme='light']")),
};
const reduced = vars(block('@media (prefers-reduced-motion: reduce)'));

const SCALES: Record<string, string> = {
  '--font-ui': "'AV Straight Quotes', -apple-system, BlinkMacSystemFont, sans-serif",
  '--font-code': "ui-monospace, 'SF Mono', monospace",
  '--text-meta': '11px',
  '--text-small': '12px',
  '--text-body': '13px',
  '--text-title': '16px',
  '--text-reading': '15px',
  '--text-reading-line': '21px',
  '--space-2': '2px',
  '--space-4': '4px',
  '--space-6': '6px',
  '--space-8': '8px',
  '--space-12': '12px',
  '--space-16': '16px',
  '--space-24': '24px',
  '--h-tree': '22px',
  '--h-nav': '28px',
  '--h-control': '26px',
  '--h-control-sm': '22px',
  '--h-header': '35px',
  '--w-trail': '44px',
  '--r-control': '4px',
  '--r-menu': '6px',
  '--r-dialog': '8px',
  '--curve': 'cubic-bezier(0.2, 0, 0, 1)',
  '--t-quick': '100ms',
  '--t-open': '150ms',
};
const SURFACES = ['--surf-bg', '--surf-sidebar', '--surf-chrome', '--surf-panel', '--surf-overlay'];
const LISTS = ['--list-hover', '--list-selected', '--list-focus-selected', '--overlay-hover'];

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('design language tokens', () => {
  it('defines the scales once, outside the themes', () => {
    for (const [name, value] of Object.entries(SCALES)) expect(root[name], name).toBe(value);
  });

  it('turns motion off under reduced motion', () => {
    expect(reduced).toEqual({ '--t-quick': '0ms', '--t-open': '0ms' });
  });

  for (const [name, theme] of Object.entries(themes)) {
    it(`gives every surface and list colour a solid 6-digit hex in ${name}`, () => {
      for (const token of [...SURFACES, ...LISTS])
        expect(theme[token], `${token} in ${name}`).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it(`keeps --fg and --fg-muted at 4.5:1 on the new surfaces in ${name}`, () => {
      for (const fg of ['--fg', '--fg-muted']) {
        for (const bg of [...SURFACES, ...LISTS])
          expect(contrast(theme[fg], theme[bg]), `${fg} on ${bg} in ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it('separates the light sidebar from the page', () => {
    expect(themes.light['--surf-bg']).toBe('#ffffff');
    expect(themes.light['--surf-sidebar']).toBe('#f3f3f3');
  });

  // Three levels (6 Dec 2026): chrome, sidebar and page read as separate panes, and every row and control state stays
  // visible on the surface it is drawn on. Ratios as WCAG contrast between the two fills.
  for (const [name, theme] of Object.entries(themes)) {
    const ratio = (a: string, b: string) => contrast(theme[a], theme[b]);
    it(`keeps chrome, sidebar and page apart in ${name}`, () => {
      expect(ratio('--surf-sidebar', '--surf-bg')).toBeGreaterThanOrEqual(1.1);
      expect(ratio('--surf-chrome', '--surf-sidebar')).toBeGreaterThanOrEqual(1.08);
      for (const other of ['--surf-sidebar', '--surf-bg'])
        expect(luminance(theme['--surf-chrome'])).toBeLessThan(luminance(theme[other]));
    });
    it(`shows every state on its surface in ${name}`, () => {
      const steps: [string, string][] = [
        ['--list-hover', '--surf-sidebar'],
        ['--list-selected', '--list-hover'],
        ['--list-focus-selected', '--list-selected'],
        ['--list-focus-selected', '--surf-sidebar'],
        ['--list-selected', '--surf-sidebar'],
        ['--field', '--surf-sidebar'],
        ['--field', '--surf-bg'],
        ['--border-strong', '--surf-sidebar'],
        ['--list-selected', '--surf-chrome'],
        ['--border-strong', '--surf-chrome'],
      ];
      for (const [a, b] of steps) expect(ratio(a, b), `${a} on ${b}`).toBeGreaterThanOrEqual(1.06);
    });
  }
});
