import { describe, expect, it } from 'bun:test';
import { ensureSyntaxTree } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { EditorState } from '@codemirror/state';
import { bracketDepths } from './bracketColors';
import { isLargeFile } from '../largeFile';
import { parseRulers } from './rulers';

function depths(doc: string) {
  const state = EditorState.create({ doc, extensions: javascript({ typescript: true }) });
  ensureSyntaxTree(state, doc.length, 5000);
  return bracketDepths(state.update({}).state)
    .map((b) => `${doc[b.from]}${b.depth}`)
    .join(' ');
}

describe('bracketDepths', () => {
  it('colours (), [] and {} by nesting depth, cycling after three', () => {
    expect(depths('f(a[b({c: 1})]);')).toBe('(0 [1 (2 {0 }0 )2 ]1 )0');
  });

  it('skips brackets in strings, comments and template text', () => {
    expect(depths(`g('(', /* [ */ \`{ \${x} }\`) // )`)).toBe('(0 )0');
  });

  it('gives the same depths from a resumed range as from a full scan', () => {
    const doc = Array.from({ length: 2000 }, (_, i) => `f(${'{'.repeat(i % 4)}[${i}]${'}'.repeat(i % 4)});`).join('\n');
    const parsed = EditorState.create({ doc, extensions: javascript({ typescript: true }) });
    ensureSyntaxTree(parsed, doc.length, 5000);
    const state = parsed.update({}).state;
    const full = bracketDepths(state);
    for (const from of [doc.length - 500, 30_000, 10_000, 0]) {
      const to = from + 400;
      expect(bracketDepths(state, from, to)).toEqual(full.filter((b) => b.from >= from && b.from <= to));
    }
  });

  it('keeps going after an unmatched closing bracket', () => {
    expect(depths('}{}')).toBe('}0 {0 }0');
  });
});

describe('parseRulers', () => {
  it('keeps positive whole columns', () => {
    expect(parseRulers('80, 120,,x, -1, 2.5')).toEqual([80, 120]);
    expect(parseRulers('')).toEqual([]);
  });
});

describe('isLargeFile', () => {
  it('is over 2 MB or 50k lines', () => {
    expect(isLargeFile('x'.repeat(2_000_000))).toBe(false);
    expect(isLargeFile('x'.repeat(2_000_001))).toBe(true);
    expect(isLargeFile('\n'.repeat(49_999))).toBe(false);
    expect(isLargeFile('\n'.repeat(50_000))).toBe(true);
  });
});
