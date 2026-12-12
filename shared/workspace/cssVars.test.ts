import { describe, expect, test } from 'bun:test';
import { parseCssVars, parseScriptCssVars, stripComments } from './cssVars';

describe('parseCssVars', () => {
  test('defs per selector with values, nested rules and uses', () => {
    const css = `:root {
  --bg: #fff;
  --fg: var(--bg);
}
[data-theme='dark'] {
  --bg: #000;
}
@media (min-width: 1px) {
  .a { --gap: 4px; color: var(--fg); }
}`;
    const { defs, uses } = parseCssVars('t.css', css);
    expect(defs.map((d) => [d.name, d.value, d.selector, d.line, d.col])).toEqual([
      ['--bg', '#fff', ':root', 2, 3],
      ['--fg', 'var(--bg)', ':root', 3, 3],
      ['--bg', '#000', "[data-theme='dark']", 6, 3],
      ['--gap', '4px', '.a', 9, 8],
    ]);
    expect(uses.map((u) => [u.name, u.line, u.col])).toEqual([
      ['--bg', 3, 13],
      ['--fg', 9, 31],
    ]);
  });

  test('comments hide defs and keep offsets', () => {
    const css = `a { /* --x: 1; */ --y: 2; }`;
    expect(parseCssVars('t.css', css).defs.map((d) => [d.name, d.col])).toEqual([['--y', 19]]);
    expect(stripComments('a{} // --z: 1;\nb{background:url(http://x)}', true)).toBe(
      `a{} ${' '.repeat(10)}\nb{background:url(http://x)}`,
    );
  });

  test('properties outside a rule are not defs', () => {
    expect(parseCssVars('t.scss', '--top: 1px;').defs).toEqual([]);
  });

  test('var() with a fallback is marked', () => {
    const { uses } = parseCssVars('t.css', 'a { color: var(--a, red); width: var( --b ); }');
    expect(uses.map((u) => [u.name, u.fallback])).toEqual([
      ['--a', true],
      ['--b', false],
    ]);
  });
});

describe('parseScriptCssVars', () => {
  test('style keys and setProperty calls are defs without a value', () => {
    const tsx =
      "<div style={{ '--fill': x, \"--panel-h\": h }} />;\nel.style.setProperty('--menu-origin', o);\nconst s = '--not-a-key';\nstyle: `--guides: 1; --unit: 2`";
    expect(parseScriptCssVars('a.tsx', tsx).map((d) => [d.name, d.line, d.col, d.value])).toEqual([
      ['--fill', 1, 16, ''],
      ['--panel-h', 1, 29, ''],
      ['--menu-origin', 2, 23, ''],
      ['--guides', 4, 9, ''],
      ['--unit', 4, 22, ''],
    ]);
  });
});
