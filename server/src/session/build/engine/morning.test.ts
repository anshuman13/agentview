import { describe, expect, it } from 'bun:test';
import { hhmm } from '../../../../../shared/build/build.js';
import { newBuild } from './engine.js';
import type { Limits } from './notBuilt.js';
import { hasRest } from './notBuilt.js';
import type { EngineBuild } from './runner.js';
import { MIN, Play } from './testPlay.js';
import type { Build, StepOut } from './types.js';
import { viewOf } from './view.js';

// What a build with a stop time says when it has ended, waits or goes on after that time.

const HOUR = 60 * MIN;
const UNTIL = 8 * HOUR;
const CLEAN: StepOut = { findings: [], checked: 'It works', unchecked: [] };
const question = { text: 'Which?', answers: [{ text: 'Yes', result: 'It does' }] };

// Three features: the first two with one task, the last with two.
class Night extends Play {
  constructor(more: Partial<Build> = {}) {
    super([]);
    this.b = newBuild(
      [1, 2, 3, 4].map((n) => ({ text: `Task ${n}`, files: [`${n}.ts`], ...(n === 4 && { after: [3] }) })),
      1,
      undefined,
      [
        { id: 'move', name: 'Move a chat', tasks: [1] },
        { id: 'mute', name: 'Mute a chat', tasks: [2] },
        { id: 'share', name: 'Share a chat', tasks: [3, 4] },
      ],
    );
    Object.assign(this.b, { until: UNTIL, final: true, ...more });
    this.send({ kind: 'begin' });
  }

  hand(out: StepOut = CLEAN) {
    const n = this.b.steps?.at(-1)?.n;
    this.send({ kind: 'step_done', ...this.live(n), out });
  }
  build(...ns: number[]) {
    for (const n of ns) this.finish(n);
    this.hand();
  }
  fails = (n: number) => this.crash(n, false);
  asks = (n: number) => this.send({ kind: 'task_blocked', ...this.live(n), needs: question });
  // The clock is at the stop time, and what is left of the build is over.
  morning() {
    this.at = UNTIL;
    this.send({ kind: 'time' });
    this.hand({});
    return this;
  }
  view(limits: Partial<Limits> = {}) {
    const ended = this.b.status === 'done' || this.b.status === 'stopped';
    const b = { id: 'b', title: 'Better chats', home: '/x', spec: 's.md', startedAt: 1, bases: {}, build: this.b };
    return viewOf(
      { ...b, ...(ended && { endedAt: this.at }) } as unknown as EngineBuild,
      [],
      {},
      {
        now: this.at,
        ...limits,
      },
    );
  }
  feature = (id: string, limits?: Partial<Limits>) => this.view(limits).parts.find((p) => p.id === id)?.notBuilt;
  why = (limits?: Partial<Limits>) => this.view(limits).why;
}
const stopped = (p: Night, why: string) => `Stopped at ${hhmm(p.at)}. ${why}`;

describe('why a night ended', () => {
  it('early, with everything built', () => {
    const p = new Night();
    expect(p.why()).toBeUndefined();
    p.build(1);
    p.build(2);
    p.build(3, 4);
    p.hand({});
    expect([p.b.status, p.why()]).toEqual(['done', stopped(p, 'Everything was built.')]);
  });

  it('early, after two searches that found nothing', () => {
    const p = new Night({ more: 'Try the chats.' });
    p.build(1);
    p.build(2);
    p.build(3, 4);
    p.hand({});
    p.hand({});
    p.hand({});
    expect(p.why()).toBe(stopped(p, 'It looked twice and found nothing more.'));
  });

  it('at the stop time, at the weekly limit, and with nothing finished', () => {
    const p = new Night();
    p.build(1);
    p.asks(2);
    p.asks(3);
    expect(p.why()).toBe('Waits for your answer.');
    p.morning();
    expect(p.why()).toBe(stopped(p, 'Nothing new started after the stop time.'));

    const week = new Night();
    week.b.week = 95;
    week.finish(1);
    week.hand({});
    expect(week.why()).toBe(stopped(week, 'The weekly limit was reached.'));

    const none = new Night();
    for (const n of [1, 2, 3]) none.fails(n);
    expect(none.why()).toBe('Waits for you. Nothing else can be built.');
    none.at = UNTIL;
    none.send({ kind: 'time' });
    expect([none.b.status, none.why()]).toEqual(['done', stopped(none, 'Nothing was finished.')]);
  });

  it('with a check that failed, and when you stopped it', () => {
    const p = new Night({ check: { command: 'test', line: 'test' }, final: undefined });
    p.finish(1);
    // Past the stop time its failure is only told.
    p.b.until = p.at;
    p.checked(1001, false);
    expect([p.b.status, p.why()]).toEqual(['done', stopped(p, 'The check of Move a chat failed.')]);

    const off = new Night();
    off.send({ kind: 'stop' });
    expect(off.why()).toBe(`You stopped it at ${hhmm(off.at)}.`);
    expect([off.feature('move')?.acts, hasRest(off.b)]).toEqual([[], false]);
  });
});

describe('why a night does not go on', () => {
  it('at a usage limit, during a restart and after your pause', () => {
    const p = new Night();
    const until = p.at + HOUR;
    p.send({ kind: 'limit', ...p.live(1), until });
    expect(p.why()).toBe(`Waits until ${hhmm(until + MIN)}. The 5-hour limit was reached.`);
    expect(p.why({ full: {} })).toContain('The weekly limit was reached.');
    p.send({ kind: 'time' }, HOUR + 2 * MIN);
    expect(p.why()).toBeUndefined();
    p.send({ kind: 'restarting', on: true });
    expect(p.why()).toBeUndefined();
    p.crash(1);
    expect(p.why()).toBe('Waits while Mekk restarts.');
    p.send({ kind: 'restart' });
    p.send({ kind: 'pause', afterTask: false, feature: 'move' });
    expect(p.why()).toBe('Paused. You paused Move a chat.');
  });

  it('at a check that only you can clear', () => {
    const p = new Night({ check: { command: 'test', line: 'test' } });
    p.finish(1);
    p.send({ kind: 'check_result', task: 1001, ok: false, yours: true, detail: 'The folder is on another branch' });
    expect(p.why()).toBe('Waits for you. The check failed: The folder is on another branch');
  });
});

describe('after the stop time', () => {
  it('says what it finishes', () => {
    const p = new Night();
    p.build(1);
    p.at = UNTIL;
    expect(p.why()).toBe('Goes on until Mute a chat is built');
    p.build(2);
    p.hand({});
    expect(p.b.status).toBe('done');
  });

  it('names the task when the rest of its feature is not started any more', () => {
    const p = new Night();
    p.build(1);
    p.build(2);
    p.at = UNTIL;
    expect(p.why()).toBe('Goes on until Task 3 is built');
  });

  it('says what it builds because you sent a screen back', () => {
    const screen = {
      id: 'list',
      name: 'List',
      app: 'phone',
      change: 'new',
      why: 'new',
      states: [],
      tasks: [1],
    } as const;
    const p = new Night({ screens: [{ ...screen, states: ['filled'], tasks: [1] }] });
    p.build(1);
    p.build(2);
    p.build(3, 4);
    p.hand({});
    p.at = UNTIL + HOUR;
    p.send({ kind: 'send_back', screen: 'list', note: 'Wider' });
    expect([p.b.status, p.why()]).toEqual(['running', 'Goes on until Move a chat is built']);
  });
});

describe('what you ask for after the stop time', () => {
  const list = { id: 'list', name: 'List', app: 'phone', change: 'new', why: 'new', states: ['filled'], tasks: [1] };
  // Only the first feature is built.
  const ended = (more: Partial<Build> = {}) => {
    const p = new Night({ screens: [list] as Build['screens'], ...more });
    p.at = UNTIL;
    p.build(1);
    p.hand({});
    expect([p.b.status, p.task(2).step]).toEqual(['done', 'open']);
    return p;
  };
  // The runner has put what goes back in the spec, as task 5.
  const added = (p: Night) => {
    const items = p.last('add')?.items.map(({ id }) => ({ id, text: 'Again' })) ?? [];
    p.send({ kind: 'added', items, found: [{ text: 'Again', files: ['1.ts'] }] });
  };
  const only = (p: Night, n: number, name: string) => {
    expect([p.b.until, p.why(), p.task(n).step]).toEqual([UNTIL, `Goes on until ${name} is built`, 'build']);
    p.finish(n);
    while (p.b.status === 'running') p.hand();
    expect([p.b.status, p.task(n).step]).toEqual(['done', 'done']);
  };

  it('builds a screen you send back, and no feature that never began', () => {
    const p = ended();
    p.send({ kind: 'send_back', screen: 'list', note: 'Wider' });
    expect(p.why()).toBe('Goes on until Move a chat is built');
    added(p);
    only(p, 5, 'Move a chat');
    expect([p.kinds(2), p.kinds(3)]).toEqual([[], []]);
    expect(p.feature('mute')?.acts).toEqual(['build_rest', 'set_aside']);
    p.send({ kind: 'build_rest' });
    expect([p.b.until, p.task(2).step]).toEqual([undefined, 'build']);
  });

  it('builds a problem you have fixed, also when Mekk restarts meanwhile', () => {
    const p = new Night();
    p.at = UNTIL;
    p.finish(1);
    p.hand({ ...CLEAN, findings: [{ text: 'It jumps', serious: false }] as StepOut['findings'] });
    p.hand({});
    p.send({ kind: 'finding', task: 1001, place: 0, again: true });
    p.send({ kind: 'restart' });
    added(p);
    only(p, 5, 'Move a chat');
    expect(p.kinds(2)).toEqual([]);
  });

  it('goes on with a task you answer, and leaves the one after it', () => {
    const p = new Night();
    p.build(1);
    p.build(2);
    p.asks(3);
    p.morning();
    p.send({ kind: 'answer', task: 3, text: 'Yes' });
    only(p, 3, 'Task 3');
    expect([p.kinds(4), p.b.until]).toEqual([[], UNTIL]);
  });

  it('builds a task you add or start over, with what it comes after', () => {
    const p = ended();
    p.send({ kind: 'add_task', text: 'Five', files: ['5.ts'] });
    only(p, 5, 'Added later');
    p.send({ kind: 'start_over', task: 4 });
    p.finish(3);
    only(p, 4, 'Share a chat');
    expect(p.kinds(2)).toEqual([]);
  });

  it('tries only what failed again while the build still goes on', () => {
    const p = new Night();
    p.fails(1);
    p.at = UNTIL;
    p.send({ kind: 'build_rest' });
    expect([p.b.until, p.task(1).step, p.task(2).step]).toEqual([UNTIL, 'open', 'build']);
    p.build(2);
    expect(p.task(1).step).toBe('build');
    p.finish(1);
    while (p.b.status === 'running') p.hand();
    expect(p.kinds(3)).toEqual([]);
  });

  it('starts nothing of it at the weekly limit', () => {
    const p = ended();
    p.send({ kind: 'send_back', screen: 'list', note: 'Wider' });
    p.b.week = 95;
    added(p);
    expect([p.b.status, p.kinds(5)]).toEqual(['done', []]);
  });
});

describe('what was not built', () => {
  // The first is built, the second failed, and the third waits for your answer.
  const ended = () => {
    const p = new Night();
    p.build(1);
    p.fails(2);
    p.asks(3);
    return p.morning();
  };

  it('says why and what you can do, for a feature and for a task', () => {
    const p = ended();
    const { tasks, questions } = p.view();
    expect([p.b.status, p.feature('move'), tasks[0].notBuilt]).toEqual(['done', undefined, undefined]);
    expect(p.feature('mute')).toEqual({ why: 'Connection lost', acts: ['build_rest', 'set_aside'] });
    expect(tasks.slice(2).map((t) => t.notBuilt)).toEqual([
      { why: 'It waits for your answer: Which?', acts: ['set_aside'] },
      { why: 'It comes after "Task 3", which is not built', acts: ['set_aside'] },
    ]);
    expect(questions.map((q) => 'task' in q && q.task)).toEqual([2, 3]);
  });

  it('says so while the build still runs only for what failed', () => {
    const p = new Night();
    p.fails(1);
    expect([p.b.status, p.feature('move')?.why, p.feature('mute')]).toEqual(['running', 'Connection lost', undefined]);
  });

  it('says from when it can go on at the weekly limit, and does not offer it before', () => {
    const p = new Night();
    p.b.week = 95;
    p.finish(1);
    p.hand({});
    const from = p.at + 30 * HOUR;
    const why = 'It was not started before the weekly limit was reached';
    expect(p.feature('mute', { full: { from } })).toEqual({ why, from, acts: ['set_aside'] });
    expect(p.view({ full: { from } }).full).toEqual({ from });
    expect(p.feature('mute')).toEqual({ why, acts: ['build_rest', 'set_aside'] });
  });

  it('is built with Build the rest, apart from what waits for your answer', () => {
    const p = ended();
    p.send({ kind: 'build_rest' });
    expect([p.b.status, p.b.until, p.task(2).step, p.task(3).step]).toEqual(['running', undefined, 'build', 'blocked']);
    expect(p.last('resume')?.say.map((s) => s.text)).toEqual([expect.stringContaining('try this task again')]);
    expect([p.why(), p.feature('mute')]).toEqual(['Goes on until Mute a chat is built', undefined]);
    expect(hasRest(p.b)).toBe(false);
  });

  it('starts what never began, and the review the weekly limit left out', () => {
    const p = new Night();
    p.b.week = 95;
    p.finish(1);
    p.hand({});
    expect(hasRest(p.b)).toBe(true);
    p.send({ kind: 'build_rest', week: 1 });
    expect(p.b.steps?.at(-1)).toMatchObject({ kind: 'review', feature: 'move' });
    p.hand();
    expect(p.task(2).step).toBe('build');
  });

  it('is left out with Leave it out, also after the end, and Build the rest leaves it alone', () => {
    const p = ended();
    p.send({ kind: 'leave_out', feature: 'share' });
    const out = { why: 'You left it out', out: true as const, acts: [] };
    const { tasks, result } = p.view();
    expect([p.b.status, p.feature('share'), tasks[3].notBuilt]).toEqual(['done', out, out]);
    expect(p.kinds(4)).toEqual(['aside']);
    expect(result?.left.filter((l) => l.task === 3)).toMatchObject([{ detail: 'You left it out' }]);
    p.send({ kind: 'build_rest' });
    expect([p.task(2).step, p.task(3).step, p.task(4).step]).toEqual(['build', 'aside', 'aside']);
  });
});
