import { describe, expect, it } from 'bun:test';
import { matchRanges, searchRegex } from './searchQuery';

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
});
