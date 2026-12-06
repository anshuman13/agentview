import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import CHART from '../../../shared/fixtures/chart-colours.json';
import { chartColor } from '../ui';

// WCAG contrast of the text, focus and outline roles in both themes of tokens.css (docs/design/accessibility.md).
const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

const blocks = (selector: RegExp) =>
  [...css.matchAll(selector)].map((m) => css.slice(m.index!, css.indexOf('\n}', m.index!)));
const vars = (block: string) =>
  Object.fromEntries([...block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

// Shared :root blocks, then the theme block, then the :root blocks after it that alias theme values.
function theme(name: 'dark' | 'light') {
  const roots = blocks(/^:root \{/gm);
  const v: Record<string, string> = {
    ...vars(roots[0]),
    ...vars(blocks(new RegExp(`^:root\\[data-theme='${name}'\\] \\{`, 'gm'))[0]),
  };
  for (const b of roots.slice(1)) Object.assign(v, vars(b));
  const resolve = (token: string): string => {
    let value = v[token];
    for (let i = 0; value?.startsWith('var(') && i < 10; i++) value = v[value.slice(4, -1).split(',')[0].trim()];
    if (!/^#[0-9a-f]{6}$/i.test(value ?? '')) throw new Error(`${token} in ${name} is ${value}, not a 6-digit hex`);
    return value;
  };
  return resolve;
}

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

const TEXT = ['--fg', '--fg-muted', '--accent-text', '--link', '--err', '--ok', '--warn'];
const SURFACES = ['--surf-bg', '--surf-sidebar', '--surf-chrome', '--surf-panel', '--surf-overlay'];
const LISTS = ['--list-hover', '--list-selected', '--list-focus-selected', '--overlay-hover'];
// --border-strong outlines fields, which are also told apart by their fill and label; it is below 3:1 today
// (docs/design/accessibility.md) and must not get fainter.
const OUTLINE_FLOOR: Record<string, number> = { dark: 1.95, light: 1.55 };

describe('token contrast', () => {
  it('computes WCAG ratios', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  for (const name of ['dark', 'light'] as const) {
    const color = theme(name);
    it(`chart series follow shared/fixtures/chart-colours.json in ${name}`, () => {
      expect(color('--surf-bg')).toBe(CHART.surface[name]);
      CHART.series.forEach((s, i) => {
        expect(color(`--${s.token}`), s.token).toBe(s[name]);
        expect(chartColor(i)).toBe(`var(--${s.token})`);
        if (s.line.includes(name))
          expect(contrast(s[name], CHART.surface[name]), `${s.token} line in ${name}`).toBeGreaterThanOrEqual(3);
      });
      expect(chartColor(CHART.series.length)).toBe(`var(--${CHART.fallback})`);
    });
    it(`text roles reach 4.5:1 on every surface in ${name}`, () => {
      for (const fg of TEXT)
        for (const bg of SURFACES)
          expect(contrast(color(fg), color(bg)), `${fg} on ${bg} in ${name}`).toBeGreaterThanOrEqual(4.5);
    });
    it(`body text reaches 4.5:1 on every list colour in ${name}`, () => {
      for (const fg of ['--fg', '--fg-muted'])
        for (const bg of LISTS)
          expect(contrast(color(fg), color(bg)), `${fg} on ${bg} in ${name}`).toBeGreaterThanOrEqual(4.5);
    });
    it(`the focus ring reaches 3:1 on --surf-bg in ${name}`, () => {
      expect(contrast(color('--focus'), color('--surf-bg'))).toBeGreaterThanOrEqual(3);
    });
    it(`--border-strong does not get fainter in ${name}`, () => {
      expect(contrast(color('--border-strong'), color('--surf-bg'))).toBeGreaterThanOrEqual(OUTLINE_FLOOR[name]);
    });
  }
});
