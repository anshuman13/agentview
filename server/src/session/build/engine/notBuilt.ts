import { hhmm } from '../../../../../shared/build/build.js';
import type { BuildNotBuilt } from '../../../../../shared/protocol.js';
import { gaveUp, stuck } from './draft.js';
import { dueStep, isRemoved } from './features.js';
import type { Build, EngineFeature, EngineTask } from './types.js';

// What a build did not build: why, from when it can go on, and what you can do about it.

// full: the weekly limit is reached, until `from` when that is known.
export type Limits = { now: number; full?: { from?: number } };

const isOver = (b: Build) => b.status === 'done' || b.status === 'stopped';

const before = (b: Build, t: EngineTask) => b.tasks.filter((o) => t.after?.includes(o.n));

function endedBy(b: Build) {
  if (b.status === 'stopped') return 'you stopped the build';
  if (b.capped) return 'the weekly limit was reached';
  if (b.night?.at(-1)?.did === 'stop time') return b.until ? hhmm(b.until) : 'the stop time';
  return 'the build ended';
}

// Why a task is not done, once the build has ended or the task cannot go on.
export function whyNot(b: Build, t: EngineTask) {
  if (t.step === 'aside') return 'You left it out';
  if (gaveUp(t) && t.needs) return t.needs.text;
  if (t.needs) return `It waits for your answer: ${t.needs.text}`;
  const first = before(b, t).find((o) => o.step === 'blocked' || stuck(b, o));
  if (first) return `It comes after "${first.text}", which ${first.step === 'aside' ? 'you left out' : 'is not built'}`;
  return `It was not ${t.tries.length ? 'finished' : 'started'} before ${endedBy(b)}`;
}

// Build the rest can build it: nothing it comes after is left out or waits for your answer.
function goesAgain(b: Build, t: EngineTask, path: number[] = []): boolean {
  if (path.includes(t.n) || !(t.step === 'open' || gaveUp(t))) return false;
  return before(b, t).every((o) => o.step === 'done' || goesAgain(b, o, [...path, t.n]));
}

// There is something for Build the rest: a task, or after the end a check or review that the weekly limit left out.
export const hasRest = (b: Build) =>
  b.status !== 'stopped' &&
  (b.tasks.some((t) => (isOver(b) || gaveUp(t)) && !t.more && goesAgain(b, t)) ||
    (b.status === 'done' && dueStep(b, true) !== null));

export function taskNotBuilt(b: Build, t: EngineTask, { now, full }: Limits): BuildNotBuilt | undefined {
  if (t.step === 'done' || t.more) return undefined;
  if (t.step === 'aside') return { why: whyNot(b, t), out: true, acts: [] };
  if (!isOver(b) && !gaveUp(t)) return undefined;
  if (b.status === 'stopped') return { why: whyNot(b, t), acts: [] };
  const again = goesAgain(b, t);
  const from = full ? full.from : b.hold;
  return {
    why: whyNot(b, t),
    ...(again && from && from > now && { from }),
    acts: [...(again && !full ? (['build_rest'] as const) : []), 'set_aside'],
  };
}

// A feature that is partly built is not left out: the rows of its tasks say what is missing.
export function featureNotBuilt(b: Build, f: EngineFeature, limits: Limits): BuildNotBuilt | undefined {
  if (isRemoved(f)) return { why: 'You removed it', out: true, removed: true, acts: [] };
  const own = b.tasks.filter((t) => f.tasks.includes(t.n) && !t.more);
  if (f.found?.out || (own.length && own.every((t) => t.step === 'aside')))
    return { why: 'You left it out', out: true, acts: [] };
  const left = own.flatMap((t) => {
    const it = taskNotBuilt(b, t, limits);
    return it && !it.out ? [{ t, it }] : [];
  });
  const first = left.find(({ t }) => gaveUp(t)) ?? left[0];
  if (!first) return undefined;
  const again = left.find(({ it }) => it.acts.includes('build_rest') || it.from)?.it;
  return { why: first.it.why, ...(again?.from && { from: again.from }), acts: (again ?? first.it).acts };
}
