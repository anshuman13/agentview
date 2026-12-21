import { expect, it } from 'bun:test';
import { blankJsonc } from './jsonLint';

it('blanks comments and trailing commas outside strings, keeping offsets', () => {
  const text = '{\n  // note\n  "a": "x, // y",\n  /* b */ "b": [1, 2,],\n}';
  const blank = blankJsonc(text);
  expect(blank.length).toBe(text.length);
  expect(JSON.parse(blank)).toEqual({ a: 'x, // y', b: [1, 2] });
});
