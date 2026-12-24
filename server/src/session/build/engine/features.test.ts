import { describe, expect, it } from 'bun:test';
import { newBuild } from './engine.js';
import { featuresOf, stateOf, withFeatures, type SavedBuild } from './features.js';
import { kindsOf, Play } from './testPlay.js';
import type { NewTask } from './types.js';
import { viewOf } from './view.js';

// Three features: the first and the last with two tasks, no file shared.
const three = (atOnce = 3, more: Record<number, Partial<NewTask>> = {}) => {
  const p = new Play([], atOnce);
  const tasks = [1, 2, 3, 4, 5].map((n) => ({ text: `Task ${n}`, files: [`${n}.ts`], ...more[n] }));
  p.b = newBuild(tasks, atOnce, undefined, [
    { id: 'a', name: 'First', tasks: [1, 2] },
    { id: 'b', name: 'Second', tasks: [3] },
    { id: 'c', name: 'Third', tasks: [4, 5] },
  ]);
  p.all = [];
  p.send({ kind: 'begin' });
  return p;
};
const states = (p: Play) => p.b.features.map((f) => stateOf(p.b, f));
const started = (p: Play) => p.all.flatMap((c) => (c.kind === 'start' ? [c.task] : []));
const saved = (p: Play, more: object = {}) =>
  ({
    id: 'x',
    title: 'Demo',
    cwd: '/x',
    home: '/x',
    spec: 's.md',
    startedAt: 1,
    bases: {},
    build: p.b,
    ...more,
  }) as never;
const shown = (p: Play) => viewOf(saved(p), [], {});

describe('the features of a build', () => {
  it('are built one after the other, also with free places', () => {
    const p = three();
    expect(started(p)).toEqual([1, 2]);
    expect(states(p)).toEqual(['running', 'waiting', 'waiting']);
    p.finish(1);
    expect(started(p)).toEqual([1, 2]);
    p.finish(2);
    expect(started(p)).toEqual([1, 2, 3]);
    expect(states(p)).toEqual(['done', 'running', 'waiting']);
    p.finish(3);
    p.finish(5);
    p.finish(4);
    expect([p.b.status, ...states(p)]).toEqual(['done', 'done', 'done', 'done']);
  });

  it('go on past one that only waits for your answer, and past one you set aside', () => {
    const p = three(1);
    p.finish(1);
    p.send({ kind: 'task_blocked', ...p.live(2), needs: { text: 'Which?' } });
    expect(started(p)).toEqual([1, 2, 3]);
    expect(states(p)).toEqual(['running', 'running', 'waiting']);
    p.send({ kind: 'set_aside', task: 2 });
    expect(states(p)[0]).toBe('done');
  });

  it('start a task of a later feature early when one needs it', () => {
    const p = three(3, { 1: { after: [5] } });
    expect(started(p)).toEqual([5, 2]);
    p.finish(5);
    expect(started(p)).toEqual([5, 2, 1]);
  });
});

describe('a paused feature', () => {
  it('stops its running tasks at once, and Resume goes on in the same sessions', () => {
    const p = three();
    expect(kindsOf(p.send({ kind: 'pause', afterTask: false, feature: 'a' }))).toEqual(['stop', 'stop']);
    expect([p.b.status, ...states(p)]).toEqual(['paused', 'paused', 'waiting', 'waiting']);
    const v = shown(p);
    expect(v.tasks.map((t) => t.state)).toEqual(['paused', 'paused', 'waiting', 'waiting', 'waiting']);
    expect([v.now, v.next]).toEqual(['Paused by you', []]);
    expect(p.send({ kind: 'time' })).toEqual([]);
    expect(p.send({ kind: 'resume', feature: 'a' })).toMatchObject([
      { kind: 'resume', session: 's1.1', why: 'paused' },
      { kind: 'resume', session: 's2.1', why: 'paused' },
    ]);
    expect([p.b.status, ...states(p)]).toEqual(['running', 'running', 'waiting', 'waiting']);
  });

  it('that has not started stops the build when it gets there, and nothing after it starts', () => {
    const p = three();
    expect(p.send({ kind: 'pause', afterTask: false, feature: 'b' })).toEqual([]);
    expect([p.b.status, ...states(p)]).toEqual(['running', 'running', 'paused', 'waiting']);
    p.finish(1);
    p.finish(2);
    expect([p.b.status, ...states(p)]).toEqual(['paused', 'done', 'paused', 'waiting']);
    expect(p.whys().at(-1)).toBe('Paused: You paused Second');
    expect(started(p)).toEqual([1, 2]);
    p.send({ kind: 'resume', feature: 'b' });
    expect(started(p)).toEqual([1, 2, 3]);
  });

  it('can be resumed before the build gets there', () => {
    const p = three();
    p.send({ kind: 'pause', afterTask: false, feature: 'b' });
    p.send({ kind: 'resume', feature: 'b' });
    p.finish(1);
    p.finish(2);
    expect([p.b.status, ...started(p)]).toEqual(['running', 1, 2, 3]);
  });

  it('stays paused when another is resumed, and Resume without a name goes on where the build stopped', () => {
    const p = three();
    p.send({ kind: 'pause', afterTask: false, feature: 'c' });
    p.send({ kind: 'pause', afterTask: false, feature: 'a' });
    p.send({ kind: 'resume' });
    expect(states(p)).toEqual(['running', 'waiting', 'paused']);
    for (const n of [1, 2, 3]) p.finish(n);
    expect([p.b.status, ...states(p)]).toEqual(['paused', 'done', 'done', 'paused']);
    p.send({ kind: 'resume' });
    expect(started(p)).toEqual([1, 2, 3, 4, 5]);
  });

  it('lets an answer to an earlier feature still go on', () => {
    const p = three(1);
    p.send({ kind: 'pause', afterTask: false, feature: 'b' });
    p.finish(1);
    p.send({ kind: 'task_blocked', ...p.live(2), needs: { text: 'Which?' } });
    expect(p.b.status).toBe('running');
    p.send({ kind: 'answer', task: 2, text: 'This' });
    p.finish(2);
    expect(p.b.status).toBe('paused');
  });

  it('is not one that is finished', () => {
    const p = three();
    p.finish(1);
    p.finish(2);
    p.send({ kind: 'pause', afterTask: false, feature: 'a' });
    expect([p.b.status, ...states(p)]).toEqual(['running', 'done', 'running', 'waiting']);
  });

  it('shows on the one the build is at when you pause the whole build', () => {
    const p = three();
    p.send({ kind: 'pause', afterTask: false });
    expect(states(p)).toEqual(['paused', 'waiting', 'waiting']);
  });
});

describe('an added feature', () => {
  const help = { id: 'a', name: 'Help', text: 'It says how.', tasks: [{ text: 'Task 6', files: ['1.ts'] }] };

  it('comes after the ones there, under an id of its own', () => {
    const p = three();
    expect(p.send({ kind: 'add_features', features: [help] })).toEqual([]);
    expect(p.b.features.at(-1)).toEqual({ id: 'a-2', name: 'Help', text: 'It says how.', tasks: [6] });
    for (const n of [1, 2, 3, 4]) p.finish(n);
    expect(started(p)).not.toContain(6);
    p.finish(5);
    expect(started(p).at(-1)).toBe(6);
    p.finish(6);
    expect(p.b.status).toBe('done');
  });

  it('opens an ended build again, but not a stopped one', () => {
    const p = three(5);
    for (const n of [1, 2, 3, 4, 5]) p.finish(n);
    p.send({ kind: 'add_features', features: [help] });
    expect([p.b.status, states(p).at(-1)]).toEqual(['running', 'running']);
    p.send({ kind: 'stop' });
    p.send({ kind: 'add_features', features: [help] });
    expect(p.b.features).toHaveLength(4);
  });

  it('leaves a single task you add in one of its own', () => {
    const p = three();
    p.send({ kind: 'add_task', text: 'Task 6', files: ['6.ts'] });
    p.send({ kind: 'add_task', text: 'Task 7', files: ['7.ts'] });
    expect(p.b.features.at(-1)).toEqual({ id: 'more', name: 'Added later', tasks: [6, 7] });
  });
});

describe('a restart in the middle', () => {
  it('goes on in the same feature', () => {
    const p = three();
    p.finish(1);
    expect(p.send({ kind: 'restart' })).toMatchObject([{ kind: 'resume', task: 2, session: 's2.1', why: 'restart' }]);
    expect(states(p)).toEqual(['running', 'waiting', 'waiting']);
    p.finish(2);
    expect(started(p)).toEqual([1, 2, 3]);
  });

  it('keeps a pause, on a running and on a waiting feature', () => {
    const p = three();
    p.send({ kind: 'pause', afterTask: false, feature: 'b' });
    p.send({ kind: 'pause', afterTask: false, feature: 'a' });
    expect(p.send({ kind: 'restart' })).toEqual([]);
    expect(states(p)).toEqual(['paused', 'paused', 'waiting']);
    expect(kindsOf(p.send({ kind: 'resume', feature: 'a' }))).toEqual(['resume', 'resume']);
    expect(states(p)).toEqual(['running', 'paused', 'waiting']);
  });
});

describe('a build saved before it had features', () => {
  const old = (p: Play, parts?: object[]) => {
    const { features: _, ...build } = p.b;
    return withFeatures(saved(p, { build, ...(parts && { parts }) }) as SavedBuild);
  };

  it('is one feature without a name when it has no parts, and goes on', () => {
    const p = new Play([['a.ts'], ['b.ts']]);
    p.finish(1);
    const b = old(p);
    expect(b.build.features).toEqual([{ id: 'more', name: '', tasks: [1, 2] }]);
    p.b = b.build;
    p.send({ kind: 'restart' });
    p.finish(2);
    expect(p.b.status).toBe('done');
  });

  it('has its parts as features, with what was added later', () => {
    const p = three();
    p.b.tasks[4].back = 's';
    p.b.screens = [{ id: 's', name: 'S', app: 'desktop', change: 'new', why: '', states: ['filled'], tasks: [1, 5] }];
    const b = old(p, [
      { id: 'a', name: 'First', tasks: [1, 2] },
      { id: 'b', name: 'Second', tasks: [3] },
    ]);
    expect(b).not.toHaveProperty('parts');
    expect(featuresOf(b)).toEqual([
      { id: 'a', name: 'First', tasks: [1, 2, 5] },
      { id: 'b', name: 'Second', tasks: [3] },
      { id: 'more', name: 'Added later', tasks: [4] },
    ]);
    expect(withFeatures(b)).toEqual(b);
  });
});
