import { describe, expect, it } from 'bun:test';
import { escapeHtml, markSegments, matchLabel } from './util';

describe('escapeHtml', () => {
  it('escapes markup and quotes', () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });
});

describe('markSegments', () => {
  const hits = (t: string, w: string[]) =>
    markSegments(t, w)
      .filter((s) => s.hit)
      .map((s) => s.text);
  it('merges overlapping and touching words into one piece', () => {
    expect(hits('abcd', ['ab', 'bc'])).toEqual(['abc']);
    expect(hits('abcd', ['ab', 'cd'])).toEqual(['abcd']);
  });
  it('matches regex characters literally', () => {
    expect(hits('f(x) * 2', ['(', '*'])).toEqual(['(', '*']);
  });
});

describe('matchLabel', () => {
  it('words the count and caps it at 500', () => {
    expect([0, 1, 2, 500, 501].map(matchLabel)).toEqual([
      'No matches',
      '1 match',
      '2 matches',
      '500 matches',
      '500+ matches',
    ]);
  });
});
