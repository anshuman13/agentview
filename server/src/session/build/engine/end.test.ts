import { describe, expect, it } from 'bun:test';
import type { ComparedScreen } from '../../../../../shared/build/design.js';
import { newBuild, step } from './engine.js';
import { answerProblem } from './problems.js';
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

// A build of one feature with its check, review and recap.
class End extends Play {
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
    const texts = items.map((a) => ({
      id: a.id,
      text: 'text' in a ? a.text : `Change ${'screen' in a ? a.screen : ''}`,
    }));
    const found = items.map((a, i) => ({
      text: texts[i].text,
      files: [],
      screens: ['screen' in a ? a.screen : 'List'],
    }));
    return this.send({ kind: 'added', items: texts, found });
  }
  toReview() {
    this.finish(1);
    this.checked(1001);
  }
  // The review with what differs on the list.
  look = (differences: ComparedScreen['differences'] = [], findings: StepOut['findings'] = []) =>
    this.handIn({ findings }, [{ id: 'list', pictures: [picture], differences }]);
}
const tasksOf = (cs: Command[]) => cs.flatMap((c) => ('task' in c ? [`${c.kind} ${c.task}`] : [c.kind]));

describe('the end of a build', () => {
  it('checks, reviews and tells, each once and in its own session, and finishes without a Good', () => {
    const p = new End([['a.ts']], [list()]);
    p.finish(1);
    expect(tasksOf(p.all).slice(-1)).toEqual(['check 1001']);
    expect(tasksOf(p.checked(1001))).toEqual(['start 1002']);
    expect(p.step?.due).toEqual(['list']);
    expect(tasksOf(p.look())).toEqual(['stop 1002', 'start 1003']);
    expect(p.b.status).toBe('running');
    expect(tasksOf(p.handIn({ parts: [] }))).toEqual(['stop 1003', 'finish']);
    expect(p.ran()).toEqual(['check', 'review', 'recap']);
    expect(p.b.screens?.[0]).toMatchObject({ shot: { task: 1002 }, compared: { differences: [] } });
    expect(p.send({ kind: 'time' })).toEqual([]);
  });

  it('looks at no screen in a build without one, and does nothing for one that skips the final check', () => {
    const p = new End([['a.ts']]);
    p.toReview();
    expect(p.step?.due).toBeUndefined();
    p.handIn({ findings: [] });
    p.handIn();
    expect([p.b.status, p.ran()]).toEqual(['done', ['check', 'review', 'recap']]);
    const small = new End([['a.ts']], [], { final: undefined, check: {} });
    small.finish(1);
    expect([small.b.status, small.b.steps]).toEqual(['done', undefined]);
  });

  it('fixes a failed check until it passes, and leaves it to you when a fix changed nothing', () => {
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
    p.added();
    p.finish(3, []);
    p.checked(1003, false);
    p.handIn({ findings: [] });
    p.handIn();
    expect([p.b.status, p.b.tasks.length]).toEqual(['done', 3]);
    expect(p.ran()).toEqual(['check', 'check', 'check', 'review', 'recap']);
    expect(p.result().check).toEqual({ result: 'failed', command: 'test' });
  });

  it('fixes all the review found in one task, until a fix changed nothing', () => {
    const p = new End([['a.ts']]);
    p.finish(1);
    p.checked(1001);
    p.handIn({
      findings: [
        { serious: true, text: 'a.ts:1 pays twice' },
        { serious: false, text: 'a.ts:2 is slow' },
      ],
    });
    expect(p.last('add')?.items).toMatchObject([
      { text: 'Fix from the final check: a.ts:1 pays twice', under: ['Also fix: a.ts:2 is slow'] },
    ]);
    p.added();
    p.finish(2);
    p.checked(1003);
    p.handIn({ findings: [{ serious: true, text: 'a.ts:1 still pays twice' }] });
    p.added();
    p.finish(3, []);
    p.checked(1005);
    p.handIn();
    expect([p.b.status, p.b.tasks.length]).toEqual(['done', 3]);
    expect(p.result().findings.map((f) => f.text)).toEqual(['a.ts:1 still pays twice']);
  });

  it('fixes what is wrong in the chat that built it, one fix for each', () => {
    const p = new End([['a.ts'], ['b.ts']]);
    const chats = () => p.all.flatMap((c) => (c.kind === 'start' && c.task < 1000 ? [[c.task, c.chat]] : []));
    p.finish(1);
    p.finish(2);
    p.checked(1001);
    p.handIn({
      findings: [
        { serious: true, text: 'a.ts:1 pays twice', built: 1 },
        { serious: true, text: 'b.ts:1 is slow', built: 2 },
        { serious: false, text: 'a.ts:2 is wide', built: 1 },
      ],
    });
    p.added();
    p.finish(3);
    p.finish(4);
    expect(p.b.tasks.slice(2).map((t) => [t.text, t.chat])).toEqual([
      ['Fix from the final check: a.ts:1 pays twice', 1],
      ['Fix from the final check: b.ts:1 is slow', 2],
    ]);
    // What a fix did wrong goes on there too. A chat that is gone is replaced by a new one.
    p.checked(1003);
    p.handIn({ findings: [{ serious: true, text: 'a.ts:3 crashes', built: 3 }] });
    p.added();
    p.send({ kind: 'session_lost', ...p.live(5), reason: 'gone' });
    expect(chats()).toEqual([
      [1, undefined],
      [2, undefined],
      [3, 's1.1'],
      [4, 's2.1'],
      [5, 's1.1'],
      [5, undefined],
    ]);
  });

  it('says whose row a fix is on, and what the review found there', () => {
    const p = new End([['a.ts']], [list()]);
    p.toReview();
    p.look([wide], [{ serious: true, text: 'a.ts:1 pays twice' }]);
    p.added();
    const { tasks, screens, steps, problems } = p.view();
    expect(tasks.map((t) => t.fix)).toEqual([undefined, {}, { task: 1 }]);
    expect(screens[0]?.back).toEqual({ text: '', differences: [wide], task: 3 });
    expect(steps.map((s) => s.result)).toEqual(['passed', undefined]);
    expect(problems).toEqual([]);
  });

  it('keeps what is still wrong until you leave it or have it fixed again', () => {
    const p = new End([['a.ts']], [list()]);
    const problems = () => p.view().problems;
    const answer = (id: string, again: boolean) =>
      answerProblem(p.b, { op: 'problem', id, again }).flatMap((e) => p.send(e));
    p.toReview();
    p.look([wide]);
    p.added();
    p.finish(2, []);
    p.checked(1003);
    p.look([wide], [{ serious: false, text: 'a.ts:2 is slow' }]);
    expect(problems()).toEqual([]);
    p.handIn();
    expect(p.b.status).toBe('done');
    const [screen, slow] = ['feature-', 'feature-more'];
    expect(problems()).toMatchObject([
      { id: screen, texts: ['It is wider'] },
      { id: slow, texts: ['a.ts:2 is slow'] },
    ]);
    answer(screen, false);
    expect([p.b.status, problems().map((x) => x.id)]).toEqual(['done', [slow]]);
    expect(answer(slow, true)).toMatchObject([
      { kind: 'add', items: [{ text: 'Fix from the final check: a.ts:2 is slow' }] },
    ]);
    expect([p.b.status, problems()]).toEqual(['running', []]);
    expect(() => answer(slow, false)).toThrow('no longer open');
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
    p.look();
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
    expect([p.b.status, p.kinds().includes('needs_you')]).toEqual(['done', false]);
    expect(p.result().unchecked).toEqual([
      'The whole change was not reviewed: Its agent stopped twice without finishing',
      'List has no picture: Its agent stopped twice without finishing',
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
      expect(p.b.status).toBe('running');
      p.send({ kind: 'merge_result', task: 1, ok: true, detail: '', week: 96 });
      p.send({ kind: 'saved', task: 1, week: 96 });
      expect([p.ran(), p.kinds(2), p.b.steps?.some((s) => s.kind === 'look')]).toEqual([['recap'], [], false]);
      // The recap is told why.
      expect(p.result().left).toMatchObject([
        { task: 2, detail: 'It was not started before the weekly limit was reached' },
      ]);
      p.handIn({ parts: [] });
      expect(p.whys()).toContain('Finished: Weekly usage reached 96%');
      expect(p.view()).toMatchObject({ state: 'done', now: 'Weekly usage reached 96%: 1 of 2 done' });
      expect(p.result().left).toMatchObject([
        { task: 2, detail: 'It was not started before the weekly limit was reached' },
      ]);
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

    it('lets a task that has begun go on after a failed merge, and adds no tasks for what a step found', () => {
      const p = new End([['a.ts'], ['b.ts']]);
      p.send({ kind: 'time', week: 95 });
      p.done(1);
      p.send({ kind: 'merge_result', task: 1, ok: false, detail: 'a.ts' });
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
  // Reviewed, before the recap.
  const reviewed = (differences: ComparedScreen['differences'] = []) => {
    const p = new End([['a.ts']], [list()]);
    p.toReview();
    p.look(differences);
    return p;
  };

  it('goes back after the end and the stop time, and only that is built, reviewed and told again', () => {
    const p = reviewed();
    p.handIn();
    p.b.until = p.at;
    expect(p.send({ kind: 'send_back', screen: 'list', note: 'Taller' }, MIN)).toMatchObject([
      { kind: 'add', items: [{ screen: 'list', note: 'Taller', round: 1, differences: [], files: ['a.ts'] }] },
    ]);
    // Asked twice, it goes back once.
    expect(p.send({ kind: 'send_back', screen: 'list', note: 'Again' })).toEqual([]);
    p.added();
    expect(p.b.screens?.[0]).toMatchObject({ back: { note: 'Taller', task: 2 }, tasks: [1, 2] });
    p.finish(2);
    p.checked(1004);
    expect(p.b.screens?.[0].back).toBeUndefined();
    // You asked for it, so what differs from the drawing now is not sent back by itself.
    p.look([wide]);
    p.handIn();
    expect([p.b.status, p.b.tasks.length]).toEqual(['done', 2]);
    expect(p.ran()?.slice(3)).toEqual(['check', 'review', 'recap']);
    expect(p.result().findings).toEqual([{ serious: false, text: 'List: It is wider' }]);
    p.send({ kind: 'accept', screen: 'list' });
    expect([p.b.status, p.b.screens?.[0].accepted]).toEqual(['done', true]);
  });

  it('is not looked at once you found it good, and has to be looked at again when a task changes it', () => {
    const p = new End([['a.ts'], ['a.ts']], [list({ tasks: [1, 2] })]);
    p.finish(1);
    p.send({ kind: 'accept', screen: 'list' });
    p.finish(2);
    expect(p.b.screens?.[0].accepted).toBeUndefined();
    p.send({ kind: 'accept', screen: 'list' });
    p.checked(1001);
    expect([p.step?.kind, p.step?.due]).toEqual(['review', undefined]);
  });

  it('loses the old picture when the task it went back for hands in none', () => {
    const p = reviewed();
    p.handIn();
    p.send({ kind: 'send_back', screen: 'list', note: '' });
    p.added();
    p.finish(2);
    expect([p.b.screens?.[0].shot, p.b.screens?.[0].back]).toEqual([undefined, undefined]);
  });

  it('goes back by itself, is looked at again, and what a fix left is in the result', () => {
    const p = reviewed([wide]);
    expect(p.last('add')?.items).toMatchObject([{ screen: 'list', note: '', differences: [wide] }]);
    p.added();
    p.finish(2, []);
    p.checked(1003);
    expect(p.step?.due).toEqual(['list']);
    p.look([wide]);
    p.handIn();
    expect(p.kinds().filter((k) => k === 'add')).toHaveLength(1);
    expect([p.b.status, p.result().findings]).toEqual(['done', [{ serious: false, text: 'List: It is wider' }]]);
  });

  describe('beside others', () => {
    const same = (id: string) => ({ id, pictures: [picture], differences: [] });
    const back = (p: End, screen: string) => p.send({ kind: 'send_back', screen, note: 'Taller' });
    // Three built screens, and the build has ended.
    const three = () => {
      const ids = ['list', 'form', 'page'];
      const p = new End(
        [['a.ts'], ['b.ts'], ['c.ts']],
        ids.map((id, i) => list({ id, name: id, tasks: [i + 1] })),
      );
      ids.forEach((_, i) => {
        p.finish(i + 1);
      });
      p.checked(1001);
      p.handIn({ findings: [] }, ids.map(same));
      p.handIn();
      expect(p.b.status).toBe('done');
      return p;
    };

    it('is looked at again alone, and a second one that goes back gets its own task', () => {
      const p = three();
      back(p, 'list');
      p.added();
      expect(back(p, 'page')).toMatchObject([{ kind: 'add', items: [{ screen: 'page', files: ['c.ts'] }] }]);
      p.added();
      expect(p.b.screens?.map((s) => s.back?.task)).toEqual([4, undefined, 5]);
      p.finish(4);
      expect(p.ran()?.length).toBe(3);
      p.finish(5);
      p.checked(1004);
      expect(p.step?.due).toEqual(['list', 'page']);
      p.handIn({}, ['list', 'page'].map(same));
      p.handIn();
      expect([p.b.status, p.ran()?.slice(3)]).toEqual(['done', ['check', 'review', 'recap']]);
    });

    it('finishes the review that runs when a second one goes back during it, and reviews once more', () => {
      const p = three();
      back(p, 'list');
      p.added();
      p.finish(4);
      p.checked(1004);
      expect(p.step?.kind).toBe('review');
      back(p, 'page');
      p.added();
      expect(p.task(5).step).toBe('open');
      p.handIn({}, [same('list')]);
      expect(p.task(5).step).toBe('build');
      p.finish(5);
      p.checked(1006);
      expect(p.step?.due).toEqual(['page']);
      p.handIn({}, [same('page')]);
      p.handIn();
      expect([p.b.status, p.ran()?.slice(3)]).toEqual(['done', ['check', 'review', 'check', 'review', 'recap']]);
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
