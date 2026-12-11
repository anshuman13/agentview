import { describe, expect, test } from 'bun:test';
import { findColors, formatColor, parseColor, toHex } from './colorFinder';
import { findPath, findUrls, resolvePath } from './linkFinder';

describe('findUrls', () => {
  test('finds URLs and drops trailing punctuation', () => {
    const text = '// see https://example.com/a?b=1, and (http://x.org/wiki/Foo_(bar)).';
    expect(findUrls(text).map((f) => f.target)).toEqual(['https://example.com/a?b=1', 'http://x.org/wiki/Foo_(bar)']);
  });
  test('offsets ranges and stops at quotes', () => {
    const [f] = findUrls("'https://a.io/x'", 10);
    expect(f).toEqual({ from: 11, to: 25, target: 'https://a.io/x' });
  });
  test('skips bare schemes', () => {
    expect(findUrls('https:// and ftp://a.b')).toEqual([]);
  });
});

describe('findPath', () => {
  test('relative paths in quotes', () => {
    expect(findPath("'./foo/bar'", 4)).toEqual({ from: 5, to: 14, target: './foo/bar' });
    expect(findPath('"../a.css"')?.target).toBe('../a.css');
  });
  test('rejects other strings', () => {
    expect(findPath("'react'")).toBeNull();
    expect(findPath('`./a/$x`')).toBeNull();
    expect(findPath("'./a b'")).toBeNull();
  });
  test('resolvePath', () => {
    expect(resolvePath('web/src/a/b.ts', '../c/d')).toBe('web/src/c/d');
    expect(resolvePath('web/b.ts', './x.css?inline')).toBe('web/x.css');
    expect(resolvePath('b.ts', '../x')).toBeNull();
  });
});

describe('colors', () => {
  test('finds each notation', () => {
    const text =
      'a: #fff; b: #12345678; c: rgb(1, 2, 3); d: rgba(0 0 0 / 50%); e: hsl(120 50% 50%); f: oklch(0.7 0.1 200);';
    expect(findColors(text).map((c) => c.value)).toEqual([
      '#fff',
      '#12345678',
      'rgb(1, 2, 3)',
      'rgba(0 0 0 / 50%)',
      'hsl(120 50% 50%)',
      'oklch(0.7 0.1 200)',
    ]);
  });
  test('skips invalid values', () => {
    const text = '#12345 #ggg a#fff &#123; rgb(300, 0, 0) rgb(1, 2) hsl(x 1% 1%) oklch(1, 2, 3) --x#fff';
    expect(findColors(text)).toEqual([]);
  });
  test('parses to RGBA', () => {
    expect(parseColor('#f008')).toEqual({ r: 255, g: 0, b: 0, a: 136 / 255 });
    expect(parseColor('rgba(0, 0, 0, 0.12)')).toEqual({ r: 0, g: 0, b: 0, a: 0.12 });
    expect(toHex(parseColor('hsl(120, 100%, 25%)') ?? { r: 0, g: 0, b: 0, a: 1 })).toBe('#008000');
    expect(toHex(parseColor('oklch(62.8% 0.2577 29.23)') ?? { r: 0, g: 0, b: 0, a: 1 })).toBe('#ff0000');
  });
  test('formats in the same notation', () => {
    expect(formatColor('#fff', '#ff0000')).toBe('#f00');
    expect(formatColor('#FFF', '#123456')).toBe('#123456'.toUpperCase());
    expect(formatColor('#ff000033', '#00ff00')).toBe('#00ff0033');
    expect(formatColor('#abcd', '#112233')).toBe('#123d');
    expect(formatColor('rgba(0, 0, 0, 0.12)', '#ff8000')).toBe('rgba(255, 128, 0, 0.12)');
    expect(formatColor('rgb(0 0 0 / 50%)', '#010203')).toBe('rgb(1 2 3 / 50%)');
    expect(formatColor('hsl(0, 0%, 0%)', '#008000')).toBe('hsl(120, 100%, 25%)');
    expect(formatColor('oklch(50% 0 0)', '#ff0000')).toBe('oklch(62.8% 0.258 29.23)');
    expect(formatColor('oklch(0.5 0 0 / 0.4)', '#ffffff')).toBe('oklch(1 0 0 / 0.4)');
  });
});
