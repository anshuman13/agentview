import type { FeatureState } from '../../../../../shared/protocol.js';
import { stuck, underway } from './draft.js';
import type { EngineBuild } from './runner.js';
import type { Build, EngineFeature, EngineScreen, EngineTask } from './types.js';

// The features of a build. They are built one after the other, in their order.

// The feature of the tasks that belong to no other, such as one you add. In a build without a plan it has them all.
export const LATER = 'more';

const own = (b: Build, f: EngineFeature) => b.tasks.filter((t) => f.tasks.includes(t.n));

// Nothing of it is left to build.
export const isBuilt = (b: Build, f: EngineFeature) => own(b, f).every((t) => t.step === 'done' || stuck(b, t));
export const hasStarted = (b: Build, f: EngineFeature) => own(b, f).some((t) => t.tries.length);

// The features whose tasks may start now, up to the one the build is at. at: that one, which has work that can go on or
// is paused. One that only waits for your answer lets the next go on.
export function turnOf(b: Build): { may: number[]; at?: EngineFeature } {
  const paused = new Set(b.features.flatMap((f) => (f.paused ? f.tasks : [])));
  const may = new Set<number>();
  // With what it comes after, also from a later feature. False when that cannot go on.
  const goesOn = (t: EngineTask, path: number[] = []): boolean => {
    if (t.step === 'done' || underway(t)) return true;
    if (t.step !== 'open' || paused.has(t.n) || path.includes(t.n)) return false;
    const before = t.after?.flatMap((n) => b.tasks.find((o) => o.n === n) ?? []) ?? [];
    const free = before.map((o) => goesOn(o, [...path, t.n])).every(Boolean);
    may.add(t.n);
    return free;
  };
  for (const f of b.features) {
    if (f.paused && !isBuilt(b, f)) return { may: [...may], at: f };
    const busy = own(b, f).filter((t) => goesOn(t) && t.step !== 'done');
    if (busy.length) return { may: [...may], at: f };
  }
  return { may: [...may] };
}

// The open tasks in the order they start, up to a paused feature.
export function comingUp(b: Build) {
  const { may } = turnOf(b);
  const stop = b.features.findIndex((f) => f.paused && !isBuilt(b, f));
  const rest = b.features.slice(0, stop < 0 ? undefined : stop).flatMap((f) => f.tasks);
  return [...new Set([...may, ...rest])].filter((n) => b.tasks.some((t) => t.n === n && t.step === 'open'));
}

export function stateOf(b: Build, f: EngineFeature): FeatureState {
  if (isBuilt(b, f)) return own(b, f).some((t) => t.step === 'done') ? 'done' : 'waiting';
  if (b.status === 'done' || b.status === 'stopped') return 'waiting';
  const started = hasStarted(b, f);
  if (f.paused || (b.status === 'paused' && (started || turnOf(b).at === f))) return 'paused';
  return started ? 'running' : 'waiting';
}

export const featureOfScreen = (b: Build, s: EngineScreen) =>
  b.features.find((f) => f.id !== LATER && f.tasks.some((n) => s.tasks.includes(n)));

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
  return { ...saved, build };
}
