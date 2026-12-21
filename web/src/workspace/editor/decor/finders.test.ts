import { describe, expect, test } from 'bun:test';
import { findColors, parseColor, toHex } from './colorFinder';
import { findPath, findUrls } from './linkFinder';

describe('findUrls', () => {
  test('finds URLs and drops trailing punctuation', () => {
    const text = '// see https://example.com/a?b=1, and (http://x.org/wiki/Foo_(bar)).';
    expect(findUrls(text).map((f) => f.target)).toEqual(['https://example.com/a?b=1', 'http://x.org/wiki/Foo_(bar)']);
  });
});

describe('findPath', () => {
  test('relative paths in quotes', () => {
    expect(findPath("'./foo/bar'", 4)).toEqual({ from: 5, to: 14, target: './foo/bar' });
    expect(findPath('"../a.css"')?.target).toBe('../a.css');
  });
});

describe('colors', () => {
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
});
