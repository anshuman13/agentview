import { describe, expect, it } from 'bun:test';
import type { GraphCommit, GraphRef } from '../../../../shared/protocol';
import { minimapDays } from './minimap';

const at = (day: number, hour: number) => new Date(2026, 2, day, hour).getTime();
const commit = (hash: string, time: number, refs: GraphRef[] = []) => ({ hash, at: time, refs }) as GraphCommit;

const page1 = [
  commit('a', at(30, 18), [{ name: 'main', kind: 'head' }]),
  commit('b', at(30, 9)),
  commit('c', at(27, 12), [{ name: 'origin/main', kind: 'remote' }]),
];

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

  it('counts across the daylight saving change as whole days', () => {
    const { days } = minimapDays([commit('x', at(30, 1)), commit('y', at(28, 23))]);
    expect(days.map((d) => new Date(d.start).getDate())).toEqual([30, 29, 28]);
  });
});
