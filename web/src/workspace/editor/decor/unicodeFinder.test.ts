import { describe, expect, test } from 'bun:test';
import { unicodeFlags } from './unicodeFinder';

const names = (text: string, confusables = true, where?: (pos: number) => 'comment' | 'string' | null) =>
  unicodeFlags(text, 0, confusables, where).map((f) => `${f.code} ${f.kind} ${JSON.stringify(f.replace)}`);

describe('unicodeFlags', () => {
  test('invisible characters', () => {
    expect(names('a\u200bb\u00a0c\u2028')).toEqual([
      'U+200B invisible ""',
      'U+00A0 invisible " "',
      'U+2028 invisible ""',
    ]);
    expect(names('\ufeffx\ufeff')).toEqual(['U+FEFF invisible ""']);
    expect(unicodeFlags('x\u200d', 10, false)[0]).toMatchObject({ from: 11, to: 12, name: 'Zero Width Joiner' });
  });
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
  test('curly quotes only outside strings and comments', () => {
    expect(names('x = \u201chi\u201d')).toEqual(['U+201C confusable "\\""', 'U+201D confusable "\\""']);
    expect(names('"it\u2019s"', true, () => 'string')).toEqual([]);
    expect(names('"раth"', true, () => 'string')).toHaveLength(2);
  });
});
