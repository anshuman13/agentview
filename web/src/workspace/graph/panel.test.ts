import { describe, expect, it } from 'bun:test';
import type { GraphCommit } from '../../../../shared/protocol';
import { panelOf, panelSlots, stepKey } from './panel';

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
