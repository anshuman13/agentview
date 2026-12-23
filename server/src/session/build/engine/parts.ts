import type { BuildPart, EngineBuild } from './runner.js';
import type { EngineScreen } from './types.js';

// The parts of a build's plan. A screen you sent back belongs to its own part, and what else was added later has one of
// its own.
export function partsOf(b: EngineBuild): BuildPart[] {
  const parts = b.parts ?? [];
  const known = new Set(parts.flatMap((p) => p.tasks));
  const added = b.build.tasks.filter((t) => !known.has(t.n));
  const home = (id?: string) => {
    const s = b.build.screens?.find((x) => x.id === id);
    return s && partOfScreen(parts, s);
  };
  const rest = added.filter((t) => !home(t.back)).map((t) => t.n);
  const own = parts.map((p) => ({
    ...p,
    tasks: [...p.tasks, ...added.filter((t) => home(t.back) === p.id).map((t) => t.n)],
  }));
  return rest.length ? [...own, { id: 'more', name: parts.length ? 'Added later' : '', tasks: rest }] : own;
}

export const partOfScreen = (parts: BuildPart[], s: EngineScreen) =>
  parts.find((p) => p.tasks.some((n) => s.tasks.includes(n)))?.id;
