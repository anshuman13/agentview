import { describe, expect, it } from 'bun:test';
import { newBuild } from './engine.js';
import { featuresOf, stateOf } from './features.js';
import { nightOf } from './night.js';
import { resultOf } from './result.js';
import type { EngineBuild } from './runner.js';
import { MIN, Play } from './testPlay.js';
import type { Build, Found } from './types.js';
import { viewOf } from './view.js';

// What a build does when all is built before its stop time.

const HOUR = 60 * MIN;
const small: Found = {
  name: 'Show the day above old messages',
  notice: 'You see which day a message is from.',
  why: 'Old messages only show a time',
  what: 'Add a line with the day',
  files: ['day.ts'],
  screens: [],
  done: 'The day is there',
};
const plan: Found = {
  name: 'Put chats in folders',
  notice: 'Chats can go in folders.',
  why: 'The list is long',
  plan: 'chat-folders',
};

class Night extends Play {
  constructor(more: Partial<Build> = {}) {
    super([]);
    this.b = newBuild(
      [1, 2].map((n) => ({ text: `Task ${n}`, files: [`${n}.ts`] })),
      1,
      undefined,
      [
        { id: 'move', name: 'Move a chat', tasks: [1] },
        { id: 'mute', name: 'Mute a chat', tasks: [2] },
      ],
    );
    Object.assign(this.b, { until: 8 * HOUR, more: 'Try the chats.', final: true, ...more });
    this.send({ kind: 'begin' });
  }

  get step() {
    return this.b.steps?.at(-1);
  }
  hand = (out: object) => this.send({ kind: 'step_done', ...this.live(this.step?.n), out });
  review = () => this.hand({ findings: [], checked: 'It works', unchecked: [] });
  build(n: number) {
    this.finish(n);
    this.review();
  }
  // Both of your own features.
  own() {
    this.build(1);
    this.build(2);
    return this;
  }
  // The runner puts what was found in the spec.
  written() {
    const items = this.last('add')?.items ?? [];
    const texts = items.map((a) => ({ id: a.id, text: 'text' in a ? a.text : '' }));
    this.send({ kind: 'added', items: texts, found: texts.map(({ text }) => ({ text, files: ['day.ts'] })) });
  }
  get saved() {
    return { id: 'b', title: 'Better chats', home: '/x', spec: 's.md', startedAt: 1, bases: {}, build: this.b };
  }
  lines = () => nightOf(this.saved as unknown as EngineBuild).map((l) => l.text);
  looks = () => this.b.steps?.filter((s) => s.kind === 'look').length ?? 0;
}

describe('when all is built before the stop time', () => {
  it('lets your task go on beside a search that asks for a permission, and starts no second one', () => {
    const p = new Night().own();
    const n = p.step?.n ?? 0;
    p.send({ kind: 'asking', ...p.live(n), what: 'Search the web' });
    p.send({ kind: 'time' });
    expect([p.step?.kind, p.looks()]).toEqual(['look', 1]);
    p.send({ kind: 'add_task', text: 'Task 3', files: [] });
    p.finish(3);
    p.review();
    p.send({ kind: 'time' }, 10 * HOUR);
    expect([p.b.status, p.task(3).step, p.looks()]).toEqual(['running', 'done', 1]);
    p.send({ kind: 'asking', ...p.live(n) });
    p.send({ kind: 'step_done', ...p.live(n), out: {} });
    expect(p.step?.kind).toBe('recap');
  });

  it('stops, unless you asked for more work', () => {
    const p = new Night({ more: undefined }).own();
    expect([p.step?.kind, p.looks()]).toEqual(['recap', 0]);
    p.hand({});
    expect(p.b.status).toBe('done');
    expect(p.lines()).toEqual([
      'Started with Move a chat',
      'Move a chat is built and reviewed',
      'Mute a chat is built and reviewed',
      'Nothing was left to build, so it stopped',
    ]);
  });

  it('builds and reviews a small thing it finds as a feature of its own, then looks again', () => {
    const p = new Night().own();
    expect(p.step?.kind).toBe('look');
    p.hand({ found: small });
    expect(p.last('add')?.items).toMatchObject([{ text: small.name, feature: 'show-the-day-above-old-messages' }]);
    p.written();
    const f = p.b.features[2];
    expect(f).toMatchObject({ name: small.name, text: small.notice, tasks: [3], found: { why: small.why } });
    expect(p.task(3).step).toBe('build');
    p.finish(3);
    expect(p.step).toMatchObject({ kind: 'review', feature: f.id });
    p.review();
    expect([stateOf(p.b, f), p.step?.kind, p.looks()]).toEqual(['done', 'look', 2]);
    // Apart from what you asked for.
    const { parts, found } = resultOf(p.saved as unknown as EngineBuild);
    expect([parts.map((x) => x.id), found]).toMatchObject([
      ['move', 'mute'],
      [{ id: f.id, state: 'done', why: small.why }],
    ]);
    expect(p.lines().slice(3)).toEqual([
      'Started looking for more work',
      `Found something small and is building it: ${small.name}`,
      `${small.name} is built and reviewed`,
    ]);
  });

  it('says of a small thing you removed that it is gone, and of a plan that you left it out', () => {
    const p = new Night().own();
    p.hand({ found: small });
    p.written();
    p.finish(3);
    p.hand({ findings: [{ serious: false, text: 'The day is grey' }], checked: 'The day', unchecked: [] });
    p.hand({ found: plan });
    p.send({ kind: 'stop' });
    const [, , day, folders] = p.b.features;
    const view = () => viewOf(p.saved as unknown as EngineBuild, [], {});
    expect(view().problems).toMatchObject([{ feature: day.id }]);
    p.send({ kind: 'removed', feature: day.id });
    p.send({ kind: 'removed', feature: 'move' });
    const { parts, problems, result } = view();
    expect(problems).toEqual([]);
    expect(parts[0].state).toBe('done');
    const removed = { why: 'You removed it', out: true, removed: true, acts: [] };
    expect(parts[2]).toMatchObject({ state: 'waiting', works: [], notBuilt: removed });
    expect(parts[3].notBuilt).toBeUndefined();
    expect(result?.found).toMatchObject([
      { id: day.id, state: 'aside' },
      { id: folders.id, state: 'plan' },
    ]);
    expect([result?.findings, result?.found[0].now]).toEqual([[], undefined]);
  });

  it('sends what the review finds in it back as any other feature', () => {
    const p = new Night().own();
    p.hand({ found: small });
    p.written();
    p.finish(3);
    p.hand({ findings: [{ serious: true, text: 'day.ts:1 wrong day' }], checked: '', unchecked: [] });
    expect(p.last('add')?.items).toMatchObject([{ feature: p.b.features[2].id }]);
    p.written();
    expect(p.task(4)).toMatchObject({ fix: true, step: 'build' });
  });

  it('leaves a new feature as a plan and looks on', () => {
    const p = new Night().own();
    p.hand({ found: plan });
    expect([p.b.tasks.length, p.last('add'), p.looks()]).toEqual([2, undefined, 2]);
    expect(p.lines().at(-1)).toBe('Found something new and wrote a plan: Put chats in folders');
    const saved = p.saved as unknown as EngineBuild;
    expect(viewOf(saved, [], {}).parts[2]).toMatchObject({
      name: plan.name,
      tasks: [],
      found: { why: plan.why, plan: 'chat-folders' },
    });
    expect(resultOf(saved).parts.map((x) => x.id)).toEqual(['move', 'mute']);
    expect(resultOf(saved).found).toMatchObject([
      { name: plan.name, state: 'plan', plan: 'chat-folders', why: plan.why },
    ]);
    p.send({ kind: 'leave_out', feature: p.b.features[2].id });
    const left = viewOf(p.saved as unknown as EngineBuild, [], {}).parts[2];
    expect(left.notBuilt).toEqual({ why: 'You left it out', out: true, acts: [] });
    expect([left.found, p.step?.kind]).toEqual([{ why: plan.why, plan: 'chat-folders' }, 'look']);
  });

  it('stops after two searches in a row that find nothing, one that failed too', () => {
    const p = new Night().own();
    p.hand({});
    p.hand({ found: plan });
    p.hand({});
    expect(p.step?.kind).toBe('look');
    p.send({ kind: 'agent_ended', ...p.live(p.step?.n), reason: 'Refused', passes: false });
    expect([p.step?.kind, p.looks()]).toEqual(['recap', 4]);
    p.hand({});
    expect([p.b.status, p.lines().at(-1)]).toEqual(['done', 'Looked twice, found nothing more and stopped']);
  });

  it('starts nothing after the stop time, and leaves what a search finds then to you', () => {
    const p = new Night().own();
    p.b.until = p.at;
    p.hand({ found: small });
    p.written();
    expect([p.task(3).step, p.step?.kind]).toEqual(['open', 'recap']);
    p.hand({});
    expect([p.b.status, p.looks()]).toEqual(['done', 1]);
    expect(resultOf(p.saved as unknown as EngineBuild).left).toMatchObject([{ task: 3, title: small.name }]);
    expect(p.lines().slice(-2)).toEqual([
      `Found something small too late to build it: ${small.name}`,
      expect.stringMatching(/^It was past \d\d:\d\d, so it stopped$/),
    ]);
  });

  it('starts no search at the stop time or at the weekly limit', () => {
    const p = new Night();
    p.build(1);
    p.finish(2);
    p.b.until = p.at;
    p.review();
    expect([p.step?.kind, p.looks()]).toEqual(['recap', 0]);
    const full = new Night();
    full.b.week = 95;
    full.finish(1);
    full.hand({});
    expect([full.b.status, full.looks(), full.lines().at(-1)]).toEqual([
      'done',
      0,
      'The weekly limit was reached, so it stopped',
    ]);
  });
});

describe('a search for more work', () => {
  it('starts while your own features wait for you, and your answer goes on beside it', () => {
    const p = new Night();
    const answers = [{ text: 'Yes', result: 'It does' }];
    p.send({ kind: 'task_blocked', ...p.live(1), needs: { text: 'Which?', answers } });
    p.build(2);
    expect([p.b.status, p.step?.kind]).toEqual(['running', 'look']);
    p.send({ kind: 'answer', task: 1, text: 'Yes' });
    expect([p.task(1).step, p.step?.step]).toEqual(['build', 'build']);
    expect(p.lines()).toEqual([
      'Started with Move a chat',
      'Move a chat has a question for you. Went on with Mute a chat',
      'Mute a chat is built and reviewed',
      'Started looking for more work',
    ]);
  });

  it('that found nothing twice leaves the build open for your answer until the stop time', () => {
    const p = new Night();
    p.send({ kind: 'task_blocked', ...p.live(1), needs: { text: 'It stopped twice' } });
    p.build(2);
    p.hand({});
    p.hand({});
    expect([p.b.status, p.looks(), p.last('wait')?.until]).toEqual(['running', 2, p.b.until]);
    expect(p.lines()[1]).toBe('Move a chat could not be built. Went on with Mute a chat');
  });

  it('waits for the usage limit, a pause and a restart', () => {
    const p = new Night();
    p.build(1);
    p.finish(2);
    p.send({ kind: 'limit', until: p.at + HOUR });
    p.review();
    expect([p.b.status, p.looks()]).toEqual(['running', 0]);
    p.send({ kind: 'time' }, HOUR + 2 * MIN);
    expect(p.looks()).toBe(1);
    p.send({ kind: 'pause', afterTask: false });
    expect(p.b.status).toBe('paused');
    p.send({ kind: 'resume' });
    p.send({ kind: 'restart' });
    expect([p.looks(), p.step?.tries.length, p.last('resume')?.task]).toEqual([1, 1, p.step?.n]);
  });

  it('can be asked for and taken back while the build runs', () => {
    const p = new Night({ until: undefined, more: undefined });
    p.send({ kind: 'set', until: 8 * HOUR, more: 'Try it.' });
    p.own();
    expect(p.step?.kind).toBe('look');
    p.send({ kind: 'set', more: null });
    p.hand({ found: undefined });
    expect([p.step?.kind, p.b.until]).toEqual(['recap', 8 * HOUR]);
    expect(featuresOf(p.saved as unknown as EngineBuild)).toHaveLength(2);
  });
});
