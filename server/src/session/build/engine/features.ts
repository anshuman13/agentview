import type { FeatureState, StepKind } from '../../../../../shared/protocol.js';
import { asking, stuck, underway } from './draft.js';
import type { EngineBuild } from './runner.js';
import type { Build, EngineFeature, EngineScreen, EngineTask } from './types.js';

// The features of a build. They are built one after the other, in their order. Once the tasks of one are merged, the check
// command runs and an agent reviews it, and then the next one starts.

// The feature of the tasks that belong to no other, such as one you add. In a build without a plan it has them all.
export const LATER = 'more';

const own = (b: Build, f: EngineFeature) => b.tasks.filter((t) => f.tasks.includes(t.n));

// You had what the search found and the build made taken out again.
export const isRemoved = (f?: EngineFeature) => Boolean(f?.found?.out && !f.found.plan);

// Nothing of it is left to build.
export const isBuilt = (b: Build, f: EngineFeature) => own(b, f).every((t) => t.step === 'done' || stuck(b, t));
// The tasks of it that this build worked on. An older search for more work was a task too.
export const madeOf = (b: Build, f: EngineFeature) =>
  own(b, f).filter((t) => t.step === 'done' && t.tries.length && !t.more);
// Its checks or reviews so far. One from a build saved before each feature had its own looked at all of them.
export const stepsOf = (b: Build, id: string | undefined, kind: StepKind) =>
  (b.steps ?? []).filter((s) => s.kind === kind && (!s.feature || s.feature === id));

export type Next = Pick<EngineTask, 'seen' | 'due' | 'feature'> & { kind: StepKind };

// The built screens nobody has looked at since they changed. A screen of several features is looked at once, after the
// last one that changes it. One without a drawing only needs a picture. end: nothing more is built.
function dueScreens(b: Build, f: EngineFeature, end: boolean) {
  const ended = (t: EngineTask) => t.tries.at(-1)?.end ?? 0;
  return (b.screens ?? []).filter((s) => {
    if (s.compared || s.accepted || s.back || !(s.version || !s.shot)) return false;
    const on = b.tasks.filter((t) => s.tasks.includes(t.n));
    if (!end && on.some((t) => t.step !== 'done' && !stuck(b, t))) return false;
    const [last] = b.features
      .flatMap((x) => madeOf(b, x))
      .filter((t) => on.includes(t))
      .sort((x, y) => ended(y) - ended(x));
    return last !== undefined && f.tasks.includes(last.n);
  });
}

// What a feature needs once its tasks are over: the check command, then the review. Again only after a new task.
function stepFor(b: Build, f: EngineFeature, end = false): Next | null {
  const made = madeOf(b, f);
  const isNew = (kind: StepKind) => (t: EngineTask) => !stepsOf(b, f.id, kind).some((s) => s.seen?.includes(t.n));
  const next = { feature: f.id, seen: made.map((t) => t.n) };
  if (b.check.command && made.some(isNew('check'))) return { kind: 'check', ...next };
  const due = dueScreens(b, f, end).map((s) => s.id);
  if (!due.length && !(b.final && made.filter((t) => t.commits.length).some(isNew('review')))) return null;
  return { kind: 'review', ...next, ...(due.length && { due }) };
}

const openSteps = (b: Build, f: EngineFeature) =>
  (b.steps ?? []).filter((s) => s.feature === f.id && s.step !== 'done');

// The next check or review of the features that are built, or with `end` of all as far as they got.
export function dueStep(b: Build, end = false): Next | null {
  for (const f of b.features) {
    // One that waits for your permission is not started twice.
    if (openSteps(b, f).length) continue;
    const next = end || isBuilt(b, f) ? stepFor(b, f, end) : null;
    if (next) return next;
  }
  return null;
}

// Each id stays the only one, since a plan does not know the features the build has.
export function freeId(b: Build, id: string) {
  const taken = (x: string) => b.features.some((f) => f.id === x);
  if (!taken(id)) return id;
  let n = 2;
  while (taken(`${id}-${n}`)) n++;
  return `${id}-${n}`;
}

export const idOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'feature';

// Built, checked and reviewed, with nothing sent back.
export const isDone = (b: Build, f: EngineFeature) =>
  isBuilt(b, f) && !openSteps(b, f).length && !b.adding?.some((a) => a.feature === f.id) && !stepFor(b, f);

export const hasStarted = (b: Build, f: EngineFeature) => own(b, f).some((t) => t.tries.length);

// Follows a task to what it comes after, also from a later feature. may: the open tasks on the way.
function follow(b: Build) {
  const paused = new Set(b.features.flatMap((f) => (f.paused ? f.tasks : [])));
  const may = new Set<number>();
  // False when it cannot go on.
  const goesOn = (t: EngineTask, path: number[] = []): boolean => {
    if (asking(t)) return false;
    if (t.step === 'done' || underway(t)) return true;
    if (t.step !== 'open' || paused.has(t.n) || path.includes(t.n)) return false;
    const before = t.after?.flatMap((n) => b.tasks.find((o) => o.n === n) ?? []) ?? [];
    const free = before.map((o) => goesOn(o, [...path, t.n])).every(Boolean);
    may.add(t.n);
    return free;
  };
  return { may, goesOn };
}

// The tasks that still start after the stop time: those you asked for since, with what they come after.
export function mayAfterStop(b: Build) {
  const wanted = b.tasks.flatMap((t) => {
    const { may, goesOn } = follow(b);
    return t.afterStop && goesOn(t) ? [...may] : [];
  });
  return [...new Set(wanted)];
}

// The features whose tasks may start now, up to the one the build is at. at: that one, which has work that can go on, is
// not reviewed yet or is paused. One that only waits for your answer lets the next go on.
export function turnOf(b: Build): { may: number[]; at?: EngineFeature } {
  const { may, goesOn } = follow(b);
  for (const f of b.features) {
    if (f.paused && !isDone(b, f)) return { may: [...may], at: f };
    const busy = own(b, f).filter((t) => goesOn(t) && t.step !== 'done');
    const inReview = isBuilt(b, f) && !isDone(b, f) && !openSteps(b, f).some(asking);
    if (busy.length || inReview) return { may: [...may], at: f };
  }
  return { may: [...may] };
}

// The open tasks in the order they start, up to a paused feature.
export function comingUp(b: Build) {
  const { may } = turnOf(b);
  const stop = b.features.findIndex((f) => f.paused && !isDone(b, f));
  const rest = b.features.slice(0, stop < 0 ? undefined : stop).flatMap((f) => f.tasks);
  return [...new Set([...may, ...rest])].filter((n) => b.tasks.some((t) => t.n === n && t.step === 'open'));
}

export function stateOf(b: Build, f: EngineFeature): FeatureState {
  if (isRemoved(f)) return 'waiting';
  const over = b.status === 'done' || b.status === 'stopped';
  if (over ? isBuilt(b, f) : isDone(b, f)) return own(b, f).some((t) => t.step === 'done') ? 'done' : 'waiting';
  if (over) return 'waiting';
  const started = hasStarted(b, f);
  if (f.paused || (b.status === 'paused' && (started || turnOf(b).at === f))) return 'paused';
  return started ? 'running' : 'waiting';
}

export const featureOfScreen = (b: Build, s: EngineScreen) =>
  b.features.find((f) => f.id !== LATER && f.tasks.some((n) => s.tasks.includes(n)));

// The last task that made the screen, apart from the fixes.
export function madeBy(b: Build, s: EngineScreen, feature?: string) {
  const own = b.features.find((f) => f.id === feature)?.tasks;
  return b.tasks.filter((t) => s.tasks.includes(t.n) && !t.fix && (!own || own.includes(t.n))).at(-1)?.n;
}

// The feature a task without one goes to, last until another is added.
export function laterOf(b: Build) {
  const last = b.features.find((f) => f.id === LATER);
  if (last) return last;
  const f: EngineFeature = { id: LATER, name: b.features.length ? 'Added later' : '', tasks: [] };
  b.features.push(f);
  return f;
}

// As the user reads them: the tasks of a build without a plan get its title once it has another feature.
export const featuresOf = ({ build, title }: Pick<EngineBuild, 'build' | 'title'>) =>
  build.features.map((f) => ({ ...f, name: f.name || (build.features.length > 1 ? title : '') }));

// A build as an older server saved it: with the parts of its plan beside its state, or without any.
export type SavedBuild = Omit<EngineBuild, 'build'> & {
  parts?: Pick<EngineFeature, 'id' | 'name' | 'tasks'>[];
  build: Omit<Build, 'features'> & { features?: EngineFeature[] };
};

export function withFeatures({ parts = [], ...saved }: SavedBuild): EngineBuild {
  if (saved.build.features) return saved as EngineBuild;
  const build: Build = { ...saved.build, features: parts.map((p) => ({ ...p, tasks: [...p.tasks] })) };
  const known = new Set(parts.flatMap((p) => p.tasks));
  for (const t of build.tasks.filter((x) => !known.has(x.n))) {
    const back = t.back && build.screens?.find((s) => s.id === t.back);
    ((back && featureOfScreen(build, back)) || laterOf(build)).tasks.push(t.n);
  }
  // The comparison was a step of its own then, and its tool is gone.
  if (build.steps) build.steps = build.steps.filter((s) => s.kind !== 'compare' || s.step === 'done');
  for (const f of build.features) {
    const mine = own(build, f).filter((t) => !t.back);
    const at = mine.map(
      (t) => build.history.filter((h) => h.task === t.n && h.did === `Task ${t.n} is done`).at(-1)?.at,
    );
    if (mine.length && mine.every((t) => t.step === 'done'))
      f.doneAt = Math.max(...at.map((x) => x ?? saved.startedAt));
  }
  return { ...saved, build };
}
