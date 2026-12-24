import { BUILD_CAP_PCT } from '../../../../../shared/build/build.js';
import type { Build, Command, EngineTask, NewTask, Say, Try } from './types.js';

// The copy of the state one event works on, with the commands it leads to.
export type Draft = { b: Build; at: number; commands: Command[] };

// The spec's tasks and the steps after them: each has an agent, tries and messages in the same way.
export const everyTask = (b: Pick<Build, 'tasks' | 'steps'>) => [...b.tasks, ...(b.steps ?? [])];
export const taskOf = (d: Draft, n: number) => everyTask(d.b).find((t) => t.n === n);

const STEP_NAMES = {
  check: 'the check',
  review: 'the review',
  compare: 'the comparison',
  recap: 'the recap',
  look: 'the search',
};
export const nameOf = (t: Pick<EngineTask, 'n' | 'kind'>) => (t.kind ? STEP_NAMES[t.kind] : `task ${t.n}`);
export const titleOf = (t: Pick<EngineTask, 'n' | 'kind'>) => {
  const name = nameOf(t);
  return `${name[0].toUpperCase()}${name.slice(1)}`;
};

// The stop time is reached.
export const late = ({ b, at }: Draft) => b.until !== undefined && b.until <= at;

// What you ask for after the stop time is still built, and nothing else.
export const askedNow = (d: Draft) => (late(d) ? { afterStop: true as const } : {});

// The weekly usage is at the cap. What runs goes on, and the build ends after it.
export const weekFull = (b: Build) => (b.week ?? 0) >= BUILD_CAP_PCT;
export const cappedAt = (pct: number) => `Weekly usage reached ${pct}%`;

// No task is started or added by itself any more.
export const closing = (d: Draft) => late(d) || weekFull(d.b);

// A task keeps its place and its files until it is merged.
export const underway = (t: EngineTask) => t.step === 'build' || t.step === 'ready';

// Its agent waits for your permission, so the others go on without it.
export const asking = (t: EngineTask) => t.step === 'build' && Boolean(t.asks);

// It failed, so you can have it tried again. Another blocked task has a question with answers.
export const gaveUp = (t: EngineTask) => t.step === 'blocked' && !t.kind && !t.needs?.answers?.length;

export const newTask = (n: number, { text, files, after, screens }: NewTask): EngineTask => ({
  n,
  text,
  files,
  ...(after?.length && { after }),
  ...(screens?.length && { screens }),
  step: 'open',
  tries: [],
  agent: 'off',
  owed: [],
  commits: [],
  nudged: false,
  stalls: 0,
  retries: 0,
  fails: 0,
  lost: 0,
});

export function note(d: Draft, did: string, why: string, task?: number) {
  const last = d.b.history.at(-1);
  if (last?.did === did && last.why === why && last.task === task) return;
  d.b.history.push({ at: d.at, ...(task !== undefined && { task }), did, why });
}

export const liveTry = (t: EngineTask) => {
  const last = t.tries.at(-1);
  return last && last.end === undefined ? last : undefined;
};

export function endTry(d: Draft, t: EngineTask, result: NonNullable<Try['result']>) {
  const live = liveTry(t);
  if (live) Object.assign(live, { end: d.at, result });
}

export function owe(d: Draft, t: EngineTask, from: Say['from'], text: string) {
  d.b.says++;
  t.owed.push({ id: d.b.says, from, text });
}

export function stopAgent(d: Draft, t: EngineTask) {
  const last = t.tries.at(-1);
  if (t.agent !== 'on' || !last) return;
  t.agent = 'stopping';
  d.commands.push({ kind: 'stop', task: t.n, try: last.n });
}

// The process is gone, so what it had not taken in goes to the next one.
export function agentGone(t: EngineTask) {
  t.agent = 'off';
  t.asks = undefined;
  for (const s of t.owed) s.sent = false;
}

// A new word from you gives a task its chances back.
export function fresh(t: EngineTask) {
  t.nudged = false;
  t.stalls = t.retries = t.fails = t.lost = 0;
}

// An open task that waits for one that is set aside, also through others.
export function stuck(b: Build, t: EngineTask, seen: number[] = []): boolean {
  if (t.step === 'aside') return true;
  if (t.step !== 'open' || seen.includes(t.n)) return false;
  return Boolean(t.after?.some((n) => b.tasks.some((o) => o.n === n && stuck(b, o, [...seen, t.n]))));
}
