import { describe, expect, it } from 'bun:test';
import type { ComparedScreen } from '../../../../../shared/build/design.js';
import { newBuild, step } from './engine.js';
import { resultOf } from './result.js';
import type { EngineBuild } from './runner.js';
import { kindsOf, MIN, Play, type Sent } from './testPlay.js';
import type { Build, Command, EngineScreen, StepOut } from './types.js';
import { linesOf, viewOf } from './view.js';

const picture = { state: 'filled', theme: 'light', file: 'list.filled.light.png' } as const;
const wide = { state: 'filled', x: 1, y: 2, text: 'It is wider' } as const;
const list = (more: Partial<EngineScreen> = {}): EngineScreen => ({
  id: 'list',
  name: 'List',
  app: 'phone',
  change: 'new',
  why: 'new',
  version: 1,
  states: ['filled'],
  tasks: [1],
  ...more,
});

// A build that ends with the last steps. Each step gives `outs`, or a result without problems.
class End extends Play {
  outs: Partial<Record<string, StepOut>> = {};
  screens: ComparedScreen[] = [];

  constructor(files: string[][], screens: EngineScreen[] = [], more: object = {}) {
    super(files);
    Object.assign(this.b, { final: true, check: { command: 'test', line: 'test' }, ...more });
    if (screens.length) this.b.screens = screens;
  }

  get step() {
    return this.b.steps?.at(-1);
  }
  ran = () => this.b.steps?.map((t) => t.kind);
  handIn(out: StepOut = {}, screens?: ComparedScreen[]) {
    const n = this.step?.n ?? 0;
    return this.send({ kind: 'step_done', task: n, try: this.step?.tries.length ?? 0, out, screens });
  }
  build = () =>
    ({ id: 'b', title: 'Demo', spec: 's.md', build: this.b, bases: {}, home: '/' }) as unknown as EngineBuild;
  result = () => resultOf(this.build());
  view = () => viewOf(this.build(), [], {});
  // The runner put these in the spec.
  added(items = this.last('add')?.items ?? []) {
    const texts = items.map((a) => ({ id: a.id, text: 'text' in a ? a.text : `Change ${a.screen}` }));
    const found = items.map((a, i) => ({
      text: texts[i].text,
      files: [],
      screens: ['screen' in a ? a.screen : 'List'],
    }));
    return this.send({ kind: 'added', items: texts, found });
  }
  toCompare() {
    this.finish(1);
    this.checked(1001);
    this.handIn({ findings: [] });
  }
  compare = (differences: ComparedScreen['differences'] = []) =>
    this.handIn({}, [{ id: 'list', pictures: [picture], differences }]);
}
const tasksOf = (cs: Command[]) => cs.flatMap((c) => ('task' in c ? [`${c.kind} ${c.task}`] : [c.kind]));

describe('the end of a build', () => {
  it('checks, reviews, compares and tells, each once and in its own session, and then finishes once', () => {
    const p = new End([['a.ts']], [list()]);
    p.finish(1);
    expect(tasksOf(p.all).slice(-1)).toEqual(['check 1001']);
    expect(tasksOf(p.checked(1001))).toEqual(['start 1002']);
    expect(tasksOf(p.handIn({ findings: [] }))).toEqual(['stop 1002', 'start 1003']);
    expect(tasksOf(p.compare())).toEqual(['stop 1003', 'start 1004']);
    expect(p.b.status).toBe('running');
    expect(tasksOf(p.handIn({ parts: [] }))).toEqual(['stop 1004', 'finish']);
    expect(p.ran()).toEqual(['check', 'review', 'compare', 'recap']);
    expect(p.send({ kind: 'time' })).toEqual([]);
  });

  it('has no comparison for a build without a screen, and nothing for one that skips the final check', () => {
    const p = new End([['a.ts']]);
    p.toCompare();
    p.handIn();
    expect([p.b.status, p.ran()]).toEqual(['done', ['check', 'review', 'recap']]);
    const small = new End([['a.ts']], [], { final: undefined });
    small.finish(1);
    expect([small.b.status, small.b.steps]).toEqual(['done', undefined]);
  });

  it('makes one task of a failed final check, checks again after it, and leaves a second failure to you', () => {
    const p = new End([['a.ts']]);
    p.finish(1);
    expect(p.checked(1001, false)).toMatchObject([
      { kind: 'add', items: [{ text: 'Fix from the final check: `test` fails', files: [] }] },
    ]);
    expect(p.ran()).toEqual(['check']);
    p.added();
    p.finish(2);
    expect(tasksOf([p.last('check') as Command])).toEqual(['check 1002']);
    p.checked(1002, false);
    p.handIn({ findings: [] });
    p.handIn();
    expect([p.b.status, p.b.tasks.length, p.ran()]).toEqual(['done', 2, ['check', 'check', 'review', 'recap']]);
    expect(p.result().check).toEqual({ result: 'failed', command: 'test' });
  });

  it('builds what the review found and does not review that again', () => {
    const p = new End([['a.ts']]);
    p.finish(1);
    p.checked(1001);
    p.handIn({
      findings: [
        { serious: true, text: 'a.ts:1 pays twice' },
        { serious: false, text: 'a.ts:2 is slow' },
      ],
    });
    p.added();
    p.finish(2);
    p.checked(1003);
    p.handIn();
    expect([p.b.status, p.ran()]).toEqual(['done', ['check', 'review', 'check', 'recap']]);
    expect(p.result().findings).toEqual([{ serious: false, text: 'a.ts:2 is slow' }]);
  });

  it('goes on after a restart in each step without doing one twice', () => {
    const p = new End([['a.ts']], [list()]);
    const again = (want: object[]) => expect(p.send({ kind: 'restart' })).toMatchObject(want);
    p.finish(1);
    again([{ kind: 'check', task: 1001 }]);
    p.checked(1001);
    again([{ kind: 'resume', task: 1002, session: 's1002.1' }]);
    p.handIn({ findings: [{ serious: true, text: 'x' }] });
    // The task may be in the spec already, which the runner looks at.
    again([{ kind: 'add', items: [{ text: 'Fix from the final check: x' }] }]);
    p.added();
    p.finish(2);
    p.checked(1003);
    again([{ kind: 'resume', task: 1004, session: 's1004.1' }]);
    p.compare();
    again([{ kind: 'resume', task: 1005, session: 's1005.1' }]);
    p.handIn();
    expect(p.b.status).toBe('done');
    expect(p.b.steps?.every((s) => s.tries.length <= 1)).toBe(true);
    again([]);
  });

  it('never waits for an agent that gives no result, and says what was not checked', () => {
    const p = new End([['a.ts']], [list()]);
    p.finish(1);
    p.checked(1001);
    p.turnEnds(false, 1002);
    p.turnEnds(false, 1002);
    p.crash(1003, false);
    p.crash(1004, false);
    expect([p.b.status, p.kinds().includes('needs_you')]).toEqual(['done', false]);
    expect(p.result().unchecked).toEqual([
      'The whole change was not reviewed: Its agent stopped twice without finishing',
      'List has no picture: Connection lost',
    ]);
  });

  it('waits for you when only you can clear the final check', () => {
    const p = new End([['a.ts']]);
    p.finish(1);
    const out = p.send({ kind: 'check_result', task: 1001, ok: false, yours: true, detail: 'Another branch' });
    expect(kindsOf(out)).toEqual(['needs_you']);
    expect(tasksOf(p.send({ kind: 'answer', task: 1001, text: 'Switched back' }))).toEqual(['check 1001']);
    p.send({ kind: 'check_result', task: 1001, ok: false, yours: true, detail: 'Another branch' });
    p.send({ kind: 'set_aside', task: 1001 });
    expect(p.step?.kind).toBe('review');
    expect(p.result().unchecked[0]).toBe('The check command did not run: You left it out');
  });

  it('runs after the stop time too, and adds no tasks then', () => {
    const p = new End([['a.ts'], ['b.ts']]);
    p.b.until = p.at + MIN;
    p.at += 2 * MIN;
    p.finish(1);
    expect(kindsOf(p.checked(1001, false))).toEqual(['start']);
    p.handIn({ findings: [{ serious: true, text: 'x' }] });
    p.handIn();
    expect([p.b.status, p.b.tasks.length, p.kinds().includes('add')]).toEqual(['done', 2, false]);
    expect(p.result()).toMatchObject({ left: [{ task: 2 }], findings: [{ text: 'x' }] });
  });

  describe('at 95% weekly usage', () => {
    it('lets what runs finish, starts nothing more and ends with the recap alone', () => {
      const p = new End([['a.ts'], ['b.ts']], [list()], { until: 60 * MIN });
      p.done(1);
      p.merged(1);
      expect(p.b.status).toBe('running');
      p.send({ kind: 'check_result', task: 1, ok: true, detail: '', week: 96 });
      p.send({ kind: 'saved', task: 1, week: 96 });
      expect([p.ran(), p.kinds(2), p.kinds().includes('look')]).toEqual([['recap'], [], false]);
      // The recap is told why.
      expect(p.result().left).toMatchObject([{ task: 2, detail: 'Weekly usage reached 96%' }]);
      p.handIn({ parts: [] });
      expect(p.whys()).toContain('Finished: Weekly usage reached 96%');
      expect(p.view()).toMatchObject({ state: 'done', now: 'Weekly usage reached 96%: 1 of 2 done' });
      expect(p.result().left).toMatchObject([{ task: 2, detail: 'Weekly usage reached 96%' }]);
      expect(p.result().unchecked).toContain('The whole change was not reviewed');
      expect(linesOf(p.build()).at(-1)?.text).toContain('the build ended, 1 of 2 tasks done. Weekly usage reached 96%');
    });

    it('goes on with every open task and the steps it left out when you give it work after the reset', () => {
      const p = new End([['a.ts'], ['b.ts']]);
      p.send({ kind: 'time', week: 95 });
      p.finish(1);
      p.handIn();
      expect(p.b.status).toBe('done');
      p.send({ kind: 'add_task', text: 'More', files: ['c.ts'], week: 1 });
      expect([p.b.status, p.task(2).step, p.view().now]).toEqual(['running', 'build', 'Task 2 runs. Next: task 3']);
      p.finish(2);
      p.finish(3);
      expect(p.step?.kind).toBe('check');
    });

    it('lets a task that has begun go on after a failed check, and adds no tasks for what a step found', () => {
      const p = new End([['a.ts'], ['b.ts']]);
      p.send({ kind: 'time', week: 95 });
      p.done(1);
      p.merged(1);
      p.checked(1, false);
      expect([p.task(1).step, p.b.status]).toEqual(['build', 'running']);

      const late = new End([['a.ts']]);
      late.finish(1);
      late.send({ kind: 'check_result', task: 1001, ok: false, detail: 'x', week: 95 });
      expect([late.ran(), late.kinds().includes('add')]).toEqual([['check', 'recap'], false]);
    });

    it('ends a build that has not begun a task, without a recap', () => {
      const b: Build = { ...newBuild([{ text: 'One', files: [] }], 1), status: 'waiting', final: true };
      const out = step(b, { kind: 'begin', at: 1, week: 95 });
      expect([out.build.status, kindsOf(out.commands)]).toEqual(['done', ['finish']]);
    });
  });

  it('keeps a pause between two steps', () => {
    const p = new End([['a.ts']]);
    p.finish(1);
    p.checked(1001);
    p.send({ kind: 'pause', afterTask: true });
    p.handIn({ findings: [] });
    expect([p.b.status, p.ran()]).toEqual(['paused', ['check', 'review']]);
    p.send({ kind: 'resume' });
    expect(p.step?.kind).toBe('recap');
  });
});

describe('a task you set aside', () => {
  const asked: Sent = { kind: 'task_blocked', task: 1, try: 1, needs: { text: 'Which?' } };

  it('lets the build reach its result, with the task and what comes after it as left', () => {
    const p = new End([['a.ts'], ['b.ts'], ['c.ts']]);
    p.task(3).after = [1];
    p.send(asked);
    p.finish(2);
    expect(p.b.steps).toBeUndefined();
    expect(p.send({ kind: 'set_aside', task: 1 })).toMatchObject([
      { kind: 'stop', task: 1 },
      { kind: 'aside', task: 1, why: 'waits for an answer: Which?' },
      { kind: 'check', task: 1001 },
    ]);
    p.checked(1001);
    p.handIn({ findings: [] });
    p.handIn({ left: [{ task: 1, title: 'Pick one', detail: 'Then it is built' }] });
    expect([p.b.status, p.task(3).step]).toEqual(['done', 'open']);
    expect(p.result().left).toMatchObject([{ task: 1, title: 'Pick one' }, { task: 3 }]);

    // Your answer takes it back, in the same session.
    const out = p.send({ kind: 'answer', task: 1, text: 'Red' });
    expect(out).toMatchObject([
      { kind: 'aside', task: 1 },
      { kind: 'resume', task: 1, session: 's1.1' },
    ]);
    p.finish(1);
    p.finish(3);
    p.checked(1004);
    p.handIn({ findings: [] });
    p.handIn();
    expect([p.b.status, p.result().left]).toEqual(['done', []]);
  });

  it('ends a build with nothing else done, without the last steps', () => {
    const p = new End([['a.ts']]);
    p.send(asked);
    p.send({ kind: 'set_aside', task: 1 });
    expect([p.b.status, p.b.steps]).toEqual(['done', undefined]);
  });
});

describe('a built screen', () => {
  const shot: Sent = { kind: 'shot', task: 1, try: 1, screen: 'list', pictures: [picture] };
  const ended = (differences: ComparedScreen['differences'] = [wide], more = {}) => {
    const p = new End([['a.ts']], [list()], more);
    p.send(shot);
    p.toCompare();
    p.compare(differences);
    return p;
  };

  it('goes back after the end and the stop time, and only that is built, compared and told again', () => {
    const p = ended([wide]);
    p.handIn();
    p.b.until = p.at;
    expect(p.send({ kind: 'send_back', screen: 'list', note: 'Taller' }, MIN)).toMatchObject([
      { kind: 'add', items: [{ screen: 'list', note: 'Taller', round: 1, differences: [wide], files: ['a.ts'] }] },
    ]);
    // Asked twice, it goes back once.
    expect(p.send({ kind: 'send_back', screen: 'list', note: 'Again' })).toEqual([]);
    p.added();
    expect(p.b.screens?.[0]).toMatchObject({ back: { note: 'Taller', task: 2 }, tasks: [1, 2] });
    p.send({ ...shot, task: 2 });
    p.finish(2);
    p.checked(1005);
    expect(p.b.screens?.[0]).toMatchObject({ shot: { task: 2 } });
    expect(p.b.screens?.[0].back).toBeUndefined();
    p.compare();
    p.handIn();
    expect([p.b.status, p.ran()?.slice(4)]).toEqual(['done', ['check', 'compare', 'recap']]);
    p.send({ kind: 'accept', screen: 'list' });
    expect([p.b.status, p.b.screens?.[0].accepted]).toEqual(['done', true]);
  });

  it('is not compared once you found it good, and has to be looked at again when a task changes it', () => {
    const p = new End([['a.ts'], ['a.ts']], [list({ tasks: [1, 2] })]);
    p.send(shot);
    p.finish(1);
    p.send({ kind: 'accept', screen: 'list' });
    p.finish(2);
    expect(p.b.screens?.[0].accepted).toBeUndefined();
    p.send({ kind: 'accept', screen: 'list' });
    p.checked(1001);
    p.handIn({ findings: [] });
    expect(p.step?.kind).toBe('recap');
  });

  it('loses the old picture when the task it went back for hands in none', () => {
    const p = ended();
    p.handIn();
    p.send({ kind: 'send_back', screen: 'list', note: '' });
    p.added();
    p.finish(2);
    expect([p.b.screens?.[0].shot, p.b.screens?.[0].back]).toEqual([undefined, undefined]);
  });

  it('goes back once by itself in a build that waits for nobody', () => {
    const p = ended([wide], { auto: true });
    expect(p.last('add')?.items).toMatchObject([{ screen: 'list', note: '' }]);
    p.added();
    p.finish(2);
    p.checked(1004);
    p.compare([wide]);
    expect(p.step?.kind).toBe('recap');
    expect(p.kinds().filter((k) => k === 'add')).toHaveLength(1);
  });

  describe('beside others', () => {
    const waiting = (p: End) => {
      const about = { home: '/', spec: 'a.md', id: 'b', title: 'B', startedAt: 0, bases: {} };
      const b = { ...about, build: p.b } as unknown as EngineBuild;
      return viewOf(b, [], {}).screens.flatMap((s) => (s.waits ? [s.id] : []));
    };
    const same = (id: string) => ({ id, pictures: [picture], differences: [] });
    const back = (p: End, screen: string) => p.send({ kind: 'send_back', screen, note: 'Taller' });
    // Three built screens, and the build has ended.
    const three = () => {
      const ids = ['list', 'form', 'page'];
      const p = new End(
        [['a.ts'], ['b.ts'], ['c.ts']],
        ids.map((id, i) => list({ id, name: id, tasks: [i + 1] })),
      );
      ids.forEach((screen, i) => {
        p.send({ ...shot, task: i + 1, screen });
        p.finish(i + 1);
      });
      p.checked(1001);
      p.handIn({ findings: [] });
      expect(waiting(p)).toEqual([]);
      p.handIn({}, ids.map(same));
      expect(waiting(p)).toEqual([]);
      p.handIn();
      expect(waiting(p)).toEqual(ids);
      return p;
    };

    it('leaves the others waiting for you, and a second one that goes back gets its own task', () => {
      const p = three();
      back(p, 'list');
      expect([p.b.status, waiting(p)]).toEqual(['running', ['form', 'page']]);
      p.added();
      p.send({ kind: 'accept', screen: 'form' });
      expect(waiting(p)).toEqual(['page']);
      expect(back(p, 'page')).toMatchObject([{ kind: 'add', items: [{ screen: 'page', files: ['c.ts'] }] }]);
      p.added();
      expect(waiting(p)).toEqual([]);
      expect(p.b.screens?.map((s) => s.back?.task)).toEqual([4, undefined, 5]);
      p.send({ ...shot, task: 4 });
      p.finish(4);
      // Its new picture is not asked before the end.
      expect([waiting(p), p.ran()?.length]).toEqual([[], 4]);
      p.send({ ...shot, task: 5, screen: 'page' });
      p.finish(5);
      p.checked(1005);
      expect(p.step?.due).toEqual(['list', 'page']);
      p.handIn({}, ['list', 'page'].map(same));
      p.handIn();
      expect([p.b.status, p.ran()?.slice(4)]).toEqual(['done', ['check', 'compare', 'recap']]);
      expect(waiting(p)).toEqual(['list', 'page']);
    });

    it('finishes the last step that runs when a second one goes back during it, and runs the steps once more', () => {
      const p = three();
      back(p, 'list');
      p.added();
      p.send({ ...shot, task: 4 });
      p.finish(4);
      p.checked(1005);
      expect(p.step?.kind).toBe('compare');
      back(p, 'page');
      p.added();
      expect(p.task(5).step).toBe('open');
      p.handIn({}, [same('list')]);
      expect(p.task(5).step).toBe('build');
      p.finish(5);
      p.checked(1007);
      expect(p.step?.due).toEqual(['page']);
      p.handIn({}, [same('page')]);
      p.handIn();
      expect(p.ran()?.slice(4)).toEqual(['check', 'compare', 'check', 'compare', 'recap']);
      expect([p.b.status, waiting(p)]).toEqual(['done', ['list', 'form', 'page']]);
    });

    it('asks again, at the end, for a screen that later work changed', () => {
      const p = three();
      back(p, 'list');
      p.added();
      p.send({ kind: 'accept', screen: 'form' });
      for (const screen of ['list', 'form', 'page']) p.send({ ...shot, task: 4, screen });
      expect(waiting(p)).toEqual([]);
      p.finish(4);
      p.checked(1005);
      p.handIn({}, ['list', 'form', 'page'].map(same));
      expect(waiting(p)).toEqual([]);
      p.handIn();
      expect(waiting(p)).toEqual(['list', 'form', 'page']);
    });

    it('asks for nothing once the build is stopped', () => {
      const p = three();
      back(p, 'list');
      p.send({ kind: 'stop' });
      expect(waiting(p)).toEqual([]);
    });
  });

  it('shows a task that a stop cut off as not done, and nothing as running', () => {
    const p = new End([['a.ts']]);
    p.send({ kind: 'stop' });
    const about = { home: '/', spec: 'a.md', id: 'b', title: 'B', startedAt: 0, bases: {} };
    const v = viewOf({ ...about, build: p.b } as unknown as EngineBuild, [], {});
    expect([v.tasks[0].state, v.running]).toEqual(['waiting', []]);
  });
});
