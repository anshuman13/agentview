import { describe, expect, test } from 'bun:test';
import { unicodeFlags } from './unicodeFinder';

const names = (text: string, confusables = true, where?: (pos: number) => 'comment' | 'string' | null) =>
  unicodeFlags(text, 0, confusables, where).map((f) => `${f.code} ${f.kind} ${JSON.stringify(f.replace)}`);

describe('unicodeFlags', () => {
  test('confusables in code', () => {
    expect(names('const раth = ｘ;')).toEqual([
      'U+0440 confusable "p"',
      'U+0430 confusable "a"',
      'U+FF58 confusable "x"',
    ]);
    expect(names('let ο = 1')).toEqual(['U+03BF confusable "o"']);
    expect(names('a \u2212 b')).toEqual(['U+2212 confusable "-"']);
  });
  test('skips real non-Latin words, Markdown and comments', () => {
    expect(names('"привет мир"')).toEqual([]);
    expect(names('ραth', false)).toEqual([]);
    expect(names('// раth', true, () => 'comment')).toEqual([]);
  });
});
