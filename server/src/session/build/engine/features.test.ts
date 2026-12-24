import { describe, expect, it } from 'bun:test';
import { newBuild } from './engine.js';
import { featuresOf, stateOf, withFeatures, type SavedBuild } from './features.js';
import { nightOf } from './night.js';
import { kindsOf, Play } from './testPlay.js';
import { resultOf } from './result.js';
import type { EngineScreen, NewTask, StepOut } from './types.js';
import { linesOf, viewOf } from './view.js';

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

  it('go on past a permission of one, which is reviewed after your answer', () => {
    const p = three(1);
    p.finish(1);
    p.send({ kind: 'asking', ...p.live(2), what: 'Install a package' });
    expect(started(p)).toEqual([1, 2, 3]);
    p.finish(3);
    expect(states(p)).toEqual(['running', 'done', 'running']);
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

describe('the check and the review of a feature', () => {
  const wide = { state: 'filled', x: 1, y: 2, text: 'It is wider' } as const;
  const picture = { state: 'filled', theme: 'light', file: 'l.png' } as const;
  const screen = (id: string, tasks: number[]): EngineScreen => ({
    id,
    name: id,
    app: 'phone',
    change: 'new',
    why: '',
    version: 1,
    states: ['filled'],
    tasks,
  });
  const reviewed = (screens: EngineScreen[] = []) => {
    const p = three();
    Object.assign(p.b, { final: true, check: { command: 'test', line: 'test' }, screens });
    return p;
  };
  const step = (p: Play) => p.b.steps?.at(-1);
  const ran = (p: Play) => p.b.steps?.map((s) => [s.kind, s.feature].filter(Boolean).join(' '));
  // Hands in the review or the recap that runs.
  const handIn = (p: Play, out: StepOut = { findings: [] }, differs: string[] = []) => {
    const { n = 0, due = [] } = step(p) ?? {};
    const screens = due.map((id) => ({ id, pictures: [picture], differences: differs.includes(id) ? [wide] : [] }));
    return p.send({ kind: 'step_done', ...p.live(n), out, ...(due.length && { screens }) });
  };
  const look = (p: Play, differs: string[] = []) => {
    p.checked(step(p)?.n);
    handIn(p, { findings: [] }, differs);
  };
  const added = (p: Play) => {
    const { items = [] } = p.last('add') ?? {};
    const texts = items.map((a) => ({ id: a.id, text: `Fix ${a.id}` }));
    p.send({ kind: 'added', items: texts, found: texts.map(({ text }) => ({ text, files: [] })) });
  };

  it('come once after all its tasks and before the next one, and the build ends without a Good', () => {
    const p = reviewed([screen('list', [1, 2])]);
    p.finish(1);
    expect([p.b.steps, p.kinds().includes('check')]).toEqual([undefined, false]);
    p.finish(2);
    expect([ran(p), started(p)]).toEqual([['check a'], [1, 2]]);
    p.checked(1001);
    expect([ran(p), step(p)?.seen, step(p)?.due]).toEqual([['check a', 'review a'], [1, 2], ['list']]);
    expect(states(p)).toEqual(['running', 'waiting', 'waiting']);
    handIn(p);
    expect([started(p).at(-1), ...states(p)]).toEqual([3, 'done', 'running', 'waiting']);
    p.finish(3);
    look(p);
    p.finish(4);
    p.finish(5);
    look(p);
    handIn(p, { parts: [] });
    expect(ran(p)).toEqual(['check a', 'review a', 'check b', 'review b', 'check c', 'review c', 'recap']);
    expect([p.b.status, p.kinds().filter((k) => k === 'check').length]).toEqual(['done', 3]);
    expect(p.b.screens?.[0].accepted).toBeUndefined();
  });

  it('come a second time only after a fix, which is a task of the same feature', () => {
    const p = reviewed([screen('list', [1])]);
    p.finish(1);
    p.finish(2);
    look(p, ['list']);
    expect([started(p), states(p)[0]]).toEqual([[1, 2, 1002], 'running']);
    added(p);
    expect([p.b.features[0].tasks, started(p).at(-1)]).toEqual([[1, 2, 6], 6]);
    p.finish(6);
    look(p, ['list']);
    expect(ran(p)).toEqual(['check a', 'review a', 'check a', 'review a']);
    expect([p.b.tasks.length, ...states(p)]).toEqual([6, 'done', 'running', 'waiting']);
    // Another feature may send its own mistakes back.
    p.finish(3);
    p.checked(step(p)?.n, false);
    expect(p.last('add')?.items).toMatchObject([{ feature: 'b', text: 'Fix from the final check: `test` fails' }]);
  });

  it('look at a screen of two features once, after the last that changes it', () => {
    const p = reviewed([screen('list', [1, 3])]);
    p.finish(1);
    p.finish(2);
    p.checked(1001);
    expect(step(p)?.due).toBeUndefined();
    handIn(p);
    p.finish(3);
    p.checked(1003);
    expect([ran(p)?.at(-1), step(p)?.due]).toEqual(['review b', ['list']]);
    handIn(p, { findings: [] }, ['list']);
    added(p);
    expect(p.b.features[1].tasks).toEqual([3, 6]);
  });

  it('wait for a task that waits for you, while the next feature goes on', () => {
    const p = reviewed();
    p.finish(1);
    p.send({ kind: 'task_blocked', ...p.live(2), needs: { text: 'Which?' } });
    p.finish(3);
    expect(ran(p)).toEqual(['check b']);
    look(p);
    p.send({ kind: 'answer', task: 2, text: 'This' });
    for (const n of [2, 4, 5]) p.finish(n);
    expect(ran(p)?.slice(2)).toEqual(['check a']);
  });

  describe('with a permission open', () => {
    const asks = (n: number, what?: string) => ({ kind: 'asking' as const, task: n, try: 1, ...(what && { what }) });
    const asking = (more: object = {}) => {
      const p = reviewed([screen('list', [1, 2])]);
      Object.assign(p.b, more);
      p.finish(1);
      p.finish(2);
      p.checked(1001);
      p.send(asks(1002, 'Open the app'));
      return p;
    };

    it('hold only their feature: the next is built and reviewed, and the build ends after your answer', () => {
      const p = asking();
      expect([started(p), states(p)]).toEqual([
        [1, 2, 1002, 3],
        ['running', 'running', 'waiting'],
      ]);
      p.finish(3);
      look(p);
      p.finish(4);
      p.finish(5);
      look(p);
      expect(ran(p)).toEqual(['check a', 'review a', 'check b', 'review b', 'check c', 'review c']);
      p.send({ kind: 'time' }, 600 * 60_000);
      expect([p.b.status, ...states(p)]).toEqual(['running', 'running', 'done', 'done']);
      p.send(asks(1002));
      p.send({ kind: 'step_done', ...p.live(1002), out: { findings: [] } });
      expect([ran(p)?.at(-1), states(p)[0]]).toEqual(['recap', 'done']);
    });

    it('let nothing start or merge once you answered, until they are done', () => {
      const p = asking();
      p.send(asks(1002));
      p.done(3);
      expect([p.task(3).step, p.b.lane, p.last('merge')?.task]).toEqual(['ready', undefined, 2]);
      p.send({ kind: 'step_done', ...p.live(1002), out: { findings: [] } });
      expect(p.last('merge')?.task).toBe(3);
    });

    it('say so in the night, and what goes on', () => {
      const p = asking({ night: [], until: 600 * 60_000 });
      expect(nightOf(saved(p)).at(-1)?.text).toBe('First has a question for you. Went on with Second');
      p.send({ kind: 'time' }, 600 * 60_000);
      const why = () => viewOf(saved(p), [], {}, { now: p.at }).why;
      expect(why()).toBe('Goes on until Second is built');
      p.finish(3);
      look(p);
      expect([p.b.status, why(), started(p).includes(4)]).toEqual(['running', 'Waits for your answer.', false]);
      p.send(asks(1002));
      p.send({ kind: 'step_done', ...p.live(1002), out: { findings: [] } });
      handIn(p, { parts: [] });
      expect(p.b.status).toBe('done');
    });

    it('wait before a paused feature, which stops the build after your answer', () => {
      const p = reviewed();
      p.send({ kind: 'pause', afterTask: false, feature: 'b' });
      p.finish(1);
      p.finish(2);
      p.checked(1001);
      p.send(asks(1002, 'Open the app'));
      expect([p.b.status, started(p)]).toEqual(['running', [1, 2, 1002]]);
      p.send(asks(1002));
      p.send({ kind: 'step_done', ...p.live(1002), out: { findings: [] } });
      expect(p.b.status).toBe('paused');
    });

    it('let a task you add go on beside the recap', () => {
      const p = reviewed();
      for (const n of [1, 2, 3, 4, 5]) {
        p.finish(n);
        if (n !== 1 && n !== 4) look(p);
      }
      const n = step(p)?.n ?? 0;
      p.send(asks(n, 'Read a file'));
      p.send({ kind: 'add_task', text: 'Task 6', files: ['6.ts'] });
      expect([step(p)?.kind, p.task(6).step]).toEqual(['recap', 'build']);
    });
  });

  it('can be paused and goes on in the same session', () => {
    const p = reviewed();
    p.finish(1);
    p.finish(2);
    p.checked(1001);
    expect(kindsOf(p.send({ kind: 'pause', afterTask: false, feature: 'a' }))).toEqual(['stop']);
    expect(states(p)[0]).toBe('paused');
    expect(p.send({ kind: 'resume', feature: 'a' })).toMatchObject([{ kind: 'resume', session: 's1002.1' }]);
  });

  it('leave one line in the chat once they are over', () => {
    const p = reviewed();
    const told = () => linesOf(saved(p)).map((l) => l.text);
    p.finish(1);
    p.finish(2);
    p.checked(1001);
    expect(told()).toEqual([]);
    handIn(p);
    expect(told()).toEqual(['Demo: First is done']);
  });

  it('name a feature nobody reviewed', () => {
    const p = reviewed();
    p.finish(1);
    p.finish(2);
    p.checked(1001);
    p.crash(1002, false);
    expect(resultOf(saved(p)).unchecked).toEqual(['First was not reviewed: Connection lost']);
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
