import { describe, expect, it } from 'bun:test';
import type { GraphCommit } from '../../../../shared/protocol';
import { extendSelected, headHistory, nextMatch, panelOf, panelSlots, stepKey, toggleSelected } from './panel';

const commits = ['a', 'b', 'c'].map((hash) => ({ hash }) as GraphCommit);

describe('panelOf', () => {
  it('places the panel after the picked row, past Working Changes', () => {
    expect(panelOf('b', 1, commits, 4)).toEqual({ at: 2, size: 4 });
    expect(panelOf('b', 0, commits, 4)).toEqual({ at: 1, size: 4 });
    expect(panelOf('work', 1, commits, 2)).toEqual({ at: 0, size: 2 });
    expect(panelOf('work', 0, commits, 2)).toBeNull();
    expect(panelOf('z', 1, commits, 2)).toBeNull();
    expect(panelOf(null, 1, commits, 2)).toBeNull();
  });
});

describe('panelSlots', () => {
  it('lists rows without a panel', () => {
    expect(panelSlots(2, 5, null)).toEqual({ from: 2, to: 5, slots: [2, 3, 4] });
  });

  it('puts the panel after its row and shifts the rows below', () => {
    expect(panelSlots(0, 8, { at: 1, size: 3 }).slots).toEqual([0, 1, 'panel', 2, 3, 4]);
  });

  it('moves window edges inside the panel out to its edges', () => {
    expect(panelSlots(3, 7, { at: 1, size: 3 })).toEqual({ from: 2, to: 7, slots: ['panel', 2, 3] });
    expect(panelSlots(0, 3, { at: 1, size: 3 })).toEqual({ from: 0, to: 5, slots: [0, 1, 'panel'] });
  });
});

describe('stepKey', () => {
  it('steps through Working Changes and the loaded commits and stops at the ends', () => {
    expect(stepKey(null, 1, 1, commits)).toBe('work');
    expect(stepKey('work', 1, 1, commits)).toBe('a');
    expect(stepKey('a', -1, 1, commits)).toBe('work');
    expect(stepKey('work', -1, 1, commits)).toBe('work');
    expect(stepKey('c', 1, 1, commits)).toBe('c');
    expect(stepKey('a', Infinity, 0, commits)).toBe('c');
    expect(stepKey('c', -Infinity, 1, commits)).toBe('work');
    expect(stepKey('gone', 1, 0, commits)).toBe('a');
    expect(stepKey(null, 1, 0, [])).toBeNull();
  });

  it('steps past the old end once the next page is loaded', () => {
    const more = [...commits, ...['d', 'e'].map((hash) => ({ hash }) as GraphCommit)];
    expect(stepKey('c', 1, 0, commits)).toBe('c');
    expect(stepKey('c', 1, 0, more)).toBe('d');
  });
});

describe('selection', () => {
  it('toggles a commit in, starting from the picked one, and out', () => {
    expect(toggleSelected([], 'a', 'c')).toEqual(['a', 'c']);
    expect(toggleSelected([], 'work', 'c')).toEqual(['c']);
    expect(toggleSelected(['a', 'c'], 'c', 'a')).toEqual(['c']);
  });

  it('grows with Shift+Up/Down from the picked row and leaves Working Changes out', () => {
    expect(extendSelected([], 'a', 1, 1, commits)).toEqual({ to: 'b', selected: ['a', 'b'] });
    expect(extendSelected(['a', 'b'], 'b', 1, 1, commits)).toEqual({ to: 'c', selected: ['a', 'b', 'c'] });
    expect(extendSelected([], 'a', -1, 1, commits)).toEqual({ to: 'work', selected: ['a'] });
    expect(extendSelected(['c'], 'c', 1, 1, commits)).toEqual({ to: 'c', selected: ['c'] });
  });

  it('lists the commits reachable from HEAD', () => {
    const c = (hash: string, parents: string[], head = false) =>
      ({ hash, parents, refs: head ? [{ name: 'main', kind: 'head' }] : [] }) as unknown as GraphCommit;
    const list = [c('s', ['b']), c('m', ['b'], true), c('b', ['r']), c('r', [])];
    expect([...headHistory(list)].sort()).toEqual(['b', 'm', 'r']);
  });
});

describe('nextMatch', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((hash) => ({ hash }));
  it('steps through the matches and wraps', () => {
    expect(nextMatch(['b', 'd'], rows, 'b', 1)).toBe('d');
    expect(nextMatch(['b', 'd'], rows, 'd', 1)).toBe('b');
    expect(nextMatch(['b', 'd'], rows, 'b', -1)).toBe('d');
  });
  it('starts from the nearest match to a picked row that is no match', () => {
    expect(nextMatch(['b', 'd'], rows, 'c', 1)).toBe('d');
    expect(nextMatch(['b', 'd'], rows, 'c', -1)).toBe('b');
    expect(nextMatch(['b', 'd'], rows, null, 1)).toBe('b');
    expect(nextMatch(['b', 'd'], rows, 'e', 1)).toBe('b');
  });
  it('counts unloaded matches as below the loaded rows', () => {
    expect(nextMatch(['d', 'z'], rows, 'e', 1)).toBe('z');
    expect(nextMatch(['d', 'z'], rows, 'e', -1)).toBe('d');
  });
  it('has nothing without matches', () => {
    expect(nextMatch([], rows, 'a', 1)).toBeNull();
  });
});
