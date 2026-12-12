import { describe, expect, it } from 'bun:test';
import { matchRanges, replaceAt, replaceIn, replaceLines, searchRegex } from './searchQuery';

const re = (q: string, o = {}) => searchRegex(q, o) as RegExp;

describe('searchRegex', () => {
  it('escapes literal text and follows case and whole word', () => {
    expect(matchRanges('a.b axb A.B', re('a.b'))).toEqual([
      [0, 3],
      [8, 11],
    ]);
    expect(matchRanges('a.b A.B', re('a.b', { caseSensitive: true }))).toEqual([[0, 3]]);
    expect(matchRanges('cat cats', re('cat', { wholeWord: true }))).toEqual([[0, 3]]);
  });

  it('reports an invalid pattern only with Regex on', () => {
    expect(searchRegex('a(', { regex: true })).toHaveProperty('error');
    expect(searchRegex('a(', {})).toBeInstanceOf(RegExp);
  });

  it('replaces with groups only with Regex on', () => {
    expect(replaceIn('foo1 foo2', re('foo(\\d)', { regex: true }), 'bar$1', true)).toBe('bar1 bar2');
    expect(replaceIn('a+b a+b', re('a+b'), '$&!')).toBe('$&! $&!');
  });
});

describe('replaceAt and replaceLines', () => {
  const text = 'foo1 foo2\nfoo3\n  foo4 foo5\n';

  it('replaces the one match at an offset, with groups and the whole match', () => {
    const r = re('foo(\\d)', { regex: true });
    expect(replaceAt(text, r, 'bar$1', true, 5)).toBe('foo1 bar2\nfoo3\n  foo4 foo5\n');
    expect(replaceAt(text, r, '[$&]', true, 0)).toBe('[foo1] foo2\nfoo3\n  foo4 foo5\n');
    expect(replaceAt(text, re('foo'), '$&', false, 10)).toBe('foo1 foo2\n$&3\n  foo4 foo5\n');
    expect(replaceAt(text, r, 'x', true, 1)).toBe(text);
  });

  it('keeps lookarounds working on the whole text', () => {
    expect(replaceAt('ab ab', re('(?<=a)b', { regex: true }), 'c', true, 4)).toBe('ab ac');
  });

  it('replaces every match on the listed lines only', () => {
    const r = re('foo(\\d)', { regex: true });
    expect(replaceLines(text, r, 'bar$1', true, [1, 3])).toBe('bar1 bar2\nfoo3\n  bar4 bar5\n');
    expect(replaceLines(text, r, 'x', true, [2])).toBe('foo1 foo2\nx\n  foo4 foo5\n');
    expect(replaceLines(text, r, 'x', true, [])).toBe(text);
    expect(replaceLines('a\n\nfoo1', r, '$1', true, [3])).toBe('a\n\n1');
  });
});

describe('replacement expansion', () => {
  it('matches String.replace for every $ form', () => {
    const text = 'ab1 ab2\nab3';
    const r = re('(?<x>a)(b)(\\d)', { regex: true });
    for (const by of ['$$', '$&', '$`', "$'", '$1$2$3', '$10', '$4', '$<x>', '$<y>', '$0', '$'])
      expect(replaceLines(text, r, by, true, [1, 2])).toBe(text.replace(r, by));
  });
});
