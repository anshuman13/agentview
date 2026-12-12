import { describe, expect, test } from 'bun:test';
import type { GraphPage } from '../../../../shared/protocol';
import { recallStep, recallSubjects } from './commitLogic';

describe('recall', () => {
  const commit = (hash: string, email: string, subject: string, stash = false) => ({
    hash,
    email,
    subject,
    parents: [] as string[],
    author: email,
    at: 0,
    refs: stash ? [{ name: 'stash@{0}', kind: 'stash' as const }] : [],
  });
  const page: GraphPage = {
    head: 'h',
    ahead: 0,
    behind: 0,
    more: false,
    commits: [
      commit('s', 'me', 'WIP on main', true),
      commit('o', 'other', 'Their change'),
      commit('x', 'me', 'Newer on a branch'),
      commit('h', 'me', 'Fix the parser'),
      commit('p', 'me', 'Fix the parser'),
      commit('q', 'me', 'Add the parser'),
    ],
  };

  test('lists HEAD first, then own commits, no stashes or repeats', () => {
    expect(recallSubjects(page, 'h')).toEqual(['Fix the parser', 'Newer on a branch', 'Add the parser']);
    expect(recallSubjects(page, 'missing')).toEqual([]);
    expect(recallSubjects(null, 'h')).toEqual([]);
  });

  test('steps up to the oldest, then down and clears after the newest', () => {
    const list = ['a', 'b'];
    expect(recallStep(list, -1, true)).toEqual({ index: 0, text: 'a' });
    expect(recallStep(list, 0, true)).toEqual({ index: 1, text: 'b' });
    expect(recallStep(list, 1, true)).toBeNull();
    expect(recallStep(list, 1, false)).toEqual({ index: 0, text: 'a' });
    expect(recallStep(list, 0, false)).toEqual({ index: -1, text: '' });
    expect(recallStep(list, -1, false)).toBeNull();
    expect(recallStep([], -1, true)).toBeNull();
  });
});
