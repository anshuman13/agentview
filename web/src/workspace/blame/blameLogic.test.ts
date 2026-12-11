import { describe, expect, it } from 'bun:test';
import { EditorState } from '@codemirror/state';
import type { GitBlame } from '../../../../shared/protocol';
import { heat, inlineLabel, lineHashes, mapLines, origLine, recentChange, UNCOMMITTED as U } from './blameLogic';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const blame: GitBlame = {
  hunks: [
    { hash: 'a', start: 1, count: 2, orig: 5 },
    { hash: 'b', start: 3, count: 1, orig: 1 },
  ],
  commits: {
    a: { author: 'Ann', email: 'ann@x', at: NOW - 2 * DAY, subject: 'Add file', message: 'Add file', path: 'f' },
    b: { author: 'Bo', email: 'bo@x', at: NOW - 3 * 30 * DAY, subject: 'Fix', message: 'Fix', path: 'f' },
  },
  me: 'ANN@x',
};

const edit = (doc: string, change: { from: number; to?: number; insert?: string }) => {
  const state = EditorState.create({ doc });
  const tr = state.update({ changes: change });
  return mapLines(lineHashes(blame, state.doc.lines), tr.changes, state.doc, tr.newDoc);
};

describe('blame lines', () => {
  it('gives a line its number in the blamed commit', () => {
    expect([origLine(blame, 'a', 2), origLine(blame, 'b', 3), origLine(blame, 'b', 2)]).toEqual([6, 1, undefined]);
  });

  it('spreads hunks over lines and leaves the rest uncommitted', () => {
    expect(lineHashes(blame, 4)).toEqual(['a', 'a', 'b', U]);
  });

  it('marks a typed line uncommitted and keeps the others', () => {
    expect(edit('one\ntwo\nthree\n', { from: 5, insert: 'x' })).toEqual(['a', U, 'b', U]);
  });

  it('shifts lines below whole lines inserted at a line start', () => {
    expect(edit('one\ntwo\nthree\n', { from: 4, insert: 'new\nnew\n' })).toEqual(['a', U, U, 'a', 'b', U]);
  });

  it('drops deleted lines and marks the joined line', () => {
    expect(edit('one\ntwo\nthree\n', { from: 3, to: 7 })).toEqual([U, 'b', U]);
  });

  it('labels the line with you, age and subject', () => {
    expect(inlineLabel('a', blame, NOW)).toBe('you, 2d · Add file');
    expect(inlineLabel('b', blame, NOW)).toBe('Bo, 3mo · Fix');
    expect(inlineLabel(U, blame, NOW)).toBe('Not committed yet');
  });

  it('sums up the newest change and the authors', () => {
    expect(recentChange(blame, ['a', 'b', 'b'], NOW)).toBe('You, 2d · 2 authors');
    expect(recentChange(blame, ['b'], NOW)).toBe('Bo, 3mo · 1 author');
    expect(recentChange(blame, ['b', U], NOW)).toBe('You, modified · 1 author');
    expect(recentChange(blame, [U, U], NOW)).toBeNull();
  });

  it('tints by age within the file', () => {
    expect([heat(0, 0, 100), heat(50, 0, 100), heat(100, 0, 100), heat(5, 5, 5)]).toEqual([0, 2, 4, 4]);
  });
});
