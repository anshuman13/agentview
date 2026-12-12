import { describe, expect, test } from 'bun:test';
import type { GitFile, GraphPage } from '../../../../shared/protocol';
import { clickPick, conflictSides, discardAsk, keyOf, recallStep, recallSubjects, targets } from './changesLogic';

const file = (path: string, status = 'M', staged = false) => ({ path, status, staged }) as GitFile;
const list = [file('a'), file('b'), file('c'), file('d')];
const none = { shift: false, toggle: false };

describe('clickPick', () => {
  test('a plain click clears the picks, opens and sets the anchor', () => {
    expect(clickPick({ picked: new Set(['w:a']), anchor: null }, list, list[1], none, null)).toEqual({
      picked: new Set(),
      anchor: 'w:b',
      open: true,
    });
  });
  test('shift picks the range from the anchor in either direction', () => {
    expect(
      clickPick({ picked: new Set(), anchor: 'w:d' }, list, list[1], { shift: true, toggle: false }, null),
    ).toEqual({
      picked: new Set(['w:b', 'w:c', 'w:d']),
      anchor: 'w:d',
      open: false,
    });
  });
  test('shift without an anchor in the list acts as a plain click', () => {
    expect(
      clickPick({ picked: new Set(), anchor: 's:a' }, list, list[2], { shift: true, toggle: false }, null).open,
    ).toBe(true);
  });
  test('toggle starts from the open file and flips the row', () => {
    expect(
      clickPick({ picked: new Set(), anchor: null }, list, list[2], { shift: false, toggle: true }, 'a').picked,
    ).toEqual(new Set(['w:a', 'w:c']));
    expect(
      clickPick({ picked: new Set(['w:a', 'w:c']), anchor: null }, list, list[2], { shift: false, toggle: true }, 'a')
        .picked,
    ).toEqual(new Set(['w:a']));
  });
});

test('keyOf tells staged from working-tree rows', () => {
  expect(keyOf(file('a', 'M', true))).toBe('s:a');
  expect(keyOf(file('a'))).toBe('w:a');
});

test('targets is the picked rows when the row is picked, else the row', () => {
  const picked = new Set(['w:a', 'w:c']);
  expect(targets(picked, list[0], list).map((f) => f.path)).toEqual(['a', 'c']);
  expect(targets(picked, list[1], list).map((f) => f.path)).toEqual(['b']);
});

test('discardAsk names one file and warns when untracked files are deleted', () => {
  expect(discardAsk([file('a')])).toMatchObject({
    title: 'Discard changes in a?',
    action: 'Discard',
  });
  expect(discardAsk([file('a'), file('n', '?')])).toMatchObject({
    title: 'Discard changes in 2 files?',
    action: 'Discard and Delete',
  });
});

describe('conflictSides', () => {
  const page = (p: Partial<GraphPage>) => ({
    commits: [],
    head: 'main',
    ahead: 0,
    behind: 0,
    more: false,
    ...p,
  });
  test('names the branches when git does, else keeps the generic labels', () => {
    expect(conflictSides(page({ operation: 'rebase', onto: 'main', branch: 'fix-login' }))).toEqual({
      ours: 'Accept All from main',
      theirs: 'Accept All from fix-login',
    });
    expect(conflictSides(page({ operation: 'rebase' }))).toEqual({
      ours: 'Accept All from Upstream',
      theirs: 'Accept All from Your Commit',
    });
    expect(conflictSides(page({ operation: 'merge', branch: 'fix-login' }))).toEqual({
      ours: 'Accept All Current',
      theirs: 'Accept All from fix-login',
    });
    expect(conflictSides(page({ operation: 'cherry-pick', branch: 'x' }))).toEqual({
      ours: 'Accept All Current',
      theirs: 'Accept All Incoming',
    });
    const pick = { sha: 'abc1234', subject: 'Fix login' };
    expect(conflictSides(page({ operation: 'cherry-pick', pick })).theirs).toBe('Accept All from abc1234');
    expect(conflictSides(page({ operation: 'revert', pick })).theirs).toBe('Accept All from Revert of abc1234');
    expect(conflictSides(page({ operation: 'revert' })).theirs).toBe('Accept All Incoming');
  });
});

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
