import { expect, test } from 'bun:test';
import { emptyLanes, layout } from './lanes';

const c = (hash: string, ...parents: string[]) => ({ hash, parents });
const lanesOf = (commits: ReturnType<typeof c>[]) => layout(emptyLanes(), commits).rows.map((r) => r.lane);
const bottoms = (commits: ReturnType<typeof c>[], at: number) =>
  layout(emptyLanes(), commits)
    .rows[at].lines.filter((l) => l.half === 'bottom')
    .map((l) => [l.from, l.to]);

test('a linear history stays in lane 0 with one line down per commit', () => {
  const commits = [c('d', 'c'), c('c', 'b'), c('b', 'a'), c('a')];
  const { rows, state } = layout(emptyLanes(), commits);
  expect(rows.map((r) => r.lane)).toEqual([0, 0, 0, 0]);
  expect(rows[0].lines).toEqual([{ half: 'bottom', from: 0, to: 0, tone: 0 }]);
  expect(rows[3].lines).toEqual([{ half: 'top', from: 0, to: 0, tone: 0 }]);
  expect(state.lanes).toEqual([]);
});

test('a side branch takes lane 1 and joins its fork point', () => {
  // main: m2 - m1 - base; feature: f1 - base
  const commits = [c('m2', 'm1'), c('f1', 'base'), c('m1', 'base'), c('base')];
  expect(lanesOf(commits)).toEqual([0, 1, 0, 0]);
  const base = layout(emptyLanes(), commits).rows[3];
  expect(base.lines.filter((l) => l.half === 'top').map((l) => [l.from, l.to])).toEqual([
    [0, 0],
    [1, 0],
  ]);
  expect(base.width).toBe(2);
});

test('a merge draws an edge from its dot to the second parent lane', () => {
  // merge of feature (f1) into main (m1), both from base
  const commits = [c('merge', 'm1', 'f1'), c('f1', 'base'), c('m1', 'base'), c('base')];
  expect(lanesOf(commits)).toEqual([0, 1, 0, 0]);
  expect(bottoms(commits, 0)).toEqual([
    [0, 0],
    [0, 1],
  ]);
  const { state } = layout(emptyLanes(), commits);
  expect(state.lanes).toEqual([]);
});

test('an octopus merge opens one lane per extra parent', () => {
  const commits = [c('o', 'a', 'b', 'd'), c('d', 'r'), c('b', 'r'), c('a', 'r'), c('r')];
  expect(bottoms(commits, 0)).toEqual([
    [0, 0],
    [0, 1],
    [0, 2],
  ]);
  expect(lanesOf(commits)).toEqual([0, 2, 1, 0, 0]);
  expect(layout(emptyLanes(), commits).rows[4].width).toBe(3);
});

test('two children of one parent keep their lanes and meet at the parent', () => {
  const commits = [c('x', 'p'), c('y', 'p'), c('p')];
  expect(lanesOf(commits)).toEqual([0, 1, 0]);
  expect(bottoms(commits, 1)).toEqual([
    [0, 0],
    [1, 1],
  ]);
  expect(layout(emptyLanes(), commits).rows[2].lines.map((l) => [l.from, l.to])).toEqual([
    [0, 0],
    [1, 0],
  ]);
});

test('a second parent already waited for joins that lane', () => {
  const commits = [c('f', 'b'), c('m', 'a', 'b'), c('a', 'b'), c('b')];
  expect(lanesOf(commits)).toEqual([0, 1, 1, 0]);
  expect(bottoms(commits, 1)).toEqual([
    [0, 0],
    [1, 1],
    [1, 0],
  ]);
});

test('pages laid out one after another give the same rows as one page', () => {
  const commits = [
    c('m3', 'm2', 'f2'),
    c('f2', 'f1'),
    c('m2', 'm1'),
    c('f1', 'm1'),
    c('t1', 'm1'),
    c('m1', 'root'),
    c('root'),
  ];
  const whole = layout(emptyLanes(), commits);
  for (const cut of [1, 2, 3, 4, 5, 6]) {
    const first = layout(emptyLanes(), commits.slice(0, cut));
    const second = layout(first.state, commits.slice(cut));
    expect([...first.rows, ...second.rows]).toEqual(whole.rows);
    expect(second.state).toEqual(whole.state);
  }
});

const stash = (hash: string, parent: string) => ({
  hash,
  parents: [parent],
  refs: [{ kind: 'stash' }],
});

test('a stash takes a side lane and ends in its parent, which keeps lane 0', () => {
  // stash s on HEAD h, then history below
  const commits = [stash('s', 'h'), c('h', 'g'), c('g')];
  const { rows } = layout(emptyLanes(), commits);
  expect(rows.map((r) => r.lane)).toEqual([1, 0, 0]);
  expect(rows[0].lines).toEqual([{ half: 'bottom', from: 1, to: 1, tone: 1 }]);
  expect(rows[1].lines.filter((l) => l.half === 'top')).toEqual([{ half: 'top', from: 1, to: 0, tone: 1 }]);
  expect(rows[1].lines.filter((l) => l.half === 'bottom')).toEqual([{ half: 'bottom', from: 0, to: 0, tone: 0 }]);
});

test('a stash on a later page sits beside the lane that waits for its parent', () => {
  const first = layout(emptyLanes(), [c('m2', 'm1'), c('f1', 'base')]);
  const next = layout(first.state, [c('m1', 'base'), stash('s', 'base'), c('base')]);
  expect(next.rows.map((r) => r.lane)).toEqual([0, 2, 0]);
  const top = next.rows[2].lines.filter((l) => l.half === 'top').map((l) => [l.from, l.to]);
  expect(top).toEqual([
    [0, 0],
    [1, 0],
    [2, 0],
  ]);
});
