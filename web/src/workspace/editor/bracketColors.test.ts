import { describe, expect, it } from 'bun:test';
import { ensureSyntaxTree } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { EditorState } from '@codemirror/state';
import { bracketDepths } from './bracketColors';
import { parseRulers } from './rulers';

function depths(doc: string) {
  const state = EditorState.create({ doc, extensions: javascript({ typescript: true }) });
  ensureSyntaxTree(state, doc.length, 5000);
  return bracketDepths(state)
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
