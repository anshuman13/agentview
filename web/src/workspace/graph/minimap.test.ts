import { describe, expect, it } from 'bun:test';
import type { GraphCommit, GraphRef } from '../../../../shared/protocol';
import { commitAtRow, minimapDays, visibleDays } from './minimap';

const at = (day: number, hour: number) => new Date(2026, 2, day, hour).getTime();
const commit = (hash: string, time: number, refs: GraphRef[] = []) => ({ hash, at: time, refs }) as GraphCommit;

const page1 = [
  commit('a', at(30, 18), [{ name: 'main', kind: 'head' }]),
  commit('b', at(30, 9)),
  commit('c', at(27, 12), [{ name: 'origin/main', kind: 'remote' }]),
];
const page2 = [commit('d', at(27, 8), [{ name: 'v1', kind: 'tag' }]), commit('e', at(25, 23))];

describe('minimapDays', () => {
  it('buckets commits per calendar day, newest first, empty days included', () => {
    const { days, dayOf } = minimapDays(page1);
    expect(days.map((d) => [new Date(d.start).getDate(), d.count, d.first])).toEqual([
      [30, 2, 0],
      [29, 0, -1],
      [28, 0, -1],
      [27, 1, 2],
    ]);
    expect(dayOf).toEqual([0, 0, 3]);
  });

  it('marks HEAD, branch and tag days', () => {
    const { days } = minimapDays([...page1, ...page2]);
    expect(days.map((d) => [d.head, d.branch, d.tag])).toEqual([
      [true, false, false],
      [false, false, false],
      [false, false, false],
      [false, true, true],
      [false, false, false],
      [false, false, false],
    ]);
  });

  it('grows with the next page and keeps the first commit of each day', () => {
    const { days, dayOf } = minimapDays([...page1, ...page2]);
    expect(days.map((d) => [d.count, d.first])).toEqual([
      [2, 0],
      [0, -1],
      [0, -1],
      [2, 2],
      [0, -1],
      [1, 4],
    ]);
    expect(dayOf).toEqual([0, 0, 3, 3, 5]);
  });

  it('counts across the daylight saving change as whole days', () => {
    const { days } = minimapDays([commit('x', at(30, 1)), commit('y', at(28, 23))]);
    expect(days.map((d) => new Date(d.start).getDate())).toEqual([30, 29, 28]);
  });

  it('is empty without commits', () => {
    expect(minimapDays([])).toEqual({ days: [], dayOf: [] });
  });
});

describe('visibleDays', () => {
  it('spans the days of the commits in view', () => {
    expect(visibleDays([0, 0, 3, 3, 5], 1, 4)).toEqual({ from: 0, to: 3 });
    expect(visibleDays([0, 0, 3, 3, 5], 4, 40)).toEqual({ from: 5, to: 5 });
    expect(visibleDays([0, 0, 3], 5, 9)).toBeNull();
  });
});

describe('commitAtRow', () => {
  it('skips Working Changes and the details panel', () => {
    expect(commitAtRow(0, 1, null)).toBe(-1);
    expect(commitAtRow(3, 1, null)).toBe(2);
    expect(commitAtRow(3, 1, { at: 1, size: 4 })).toBe(0);
    expect(commitAtRow(8, 1, { at: 1, size: 4 })).toBe(3);
  });
});
