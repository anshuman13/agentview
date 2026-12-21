import { describe, expect, it } from 'bun:test';
import { EditorState } from '@codemirror/state';
import type { GitBlame } from '../../../../shared/protocol';
import { lineHashes, mapLines, UNCOMMITTED as U } from './blameLogic';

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
});
