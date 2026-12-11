import { describe, expect, it } from 'bun:test';
import { matchRanges, replaceIn, searchRegex } from './searchQuery';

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
