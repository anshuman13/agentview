import { buildOrder, planScreens, type Plan } from '../../../../../shared/build/plan/plan.js';
import { joinedTasks, planSpecPath, withoutBoxes } from '../../../../../shared/build/plan/spec.js';
import { designDir, versionFile } from '../../../../../shared/build/design.js';
import { keepVersion, readState, readVersion, writeIn, writeState } from '../design/designFiles.js';
import { specFile } from '../engine/brief.js';
import type { EngineBuild, Joining } from '../engine/runner.js';
import { designScreens } from '../engine/screens.js';
import { settledTasks } from './before.js';
import { readSpec, type SavedPlan } from './planFiles.js';

// An approved plan whose parts become features of a build that goes on. Its own spec keeps the rules and the requirements.

// The build has one folder for its drawings and pictures, so the approved drawings go there.
function copyDrawings(home: string, { plan, drawn }: SavedPlan, to: string) {
  const from = readState(home, plan.slug);
  const state = readState(home, to);
  if (!from || !state) throw new Error('The drawings of the build or of this plan cannot be read');
  for (const [screen, { version }] of Object.entries(drawn)) {
    const got = readVersion(home, plan.slug, screen, version);
    if ('problem' in got) throw new Error(`The drawing ${versionFile(screen, version)} is gone`);
    writeIn(home, designDir(to), versionFile(screen, version), got.data);
    keepVersion(home, to, screen, version, got.data);
  }
  const ids = planScreens(plan).map((s) => s.id);
  const others = <T extends { screen: string }>(list: T[]) => list.filter((v) => !ids.includes(v.screen));
  const approved = from.versions.filter((v) => drawn[v.screen]?.version === v.version);
  const kept = state.list.screens.filter((s) => !ids.includes(s.id));
  writeState(home, to, {
    ...state,
    list: { ...state.list, screens: [...kept, ...from.list.screens] },
    draw: [...new Set([...state.draw, ...from.draw])],
    versions: [...others(state.versions), ...approved],
    approved: { ...state.approved, ...from.approved },
  });
}

export const sameScreen = (b: EngineBuild, plan: Plan) =>
  planScreens(plan).find((s) =>
    b.build.screens?.some((x) => x.id === s.id || x.name.toLowerCase() === s.name.toLowerCase()),
  )?.name;

// from: how many tasks the build has.
export function joinPlan(b: EngineBuild, saved: SavedPlan, from: number): Joining {
  const { plan, drawn } = saved;
  const same = sameScreen(b, plan);
  if (same)
    throw new Error(`The build already changes the screen ${same}. Ask the chat to give it another id and name`);
  const screens = designScreens(b.home, plan.slug) ?? [];
  if (screens.length && b.design && b.design !== plan.slug) copyDrawings(b.home, saved, b.design);
  const versions = Object.fromEntries(Object.entries(drawn).map(([id, d]) => [id, d.version]));
  const file = specFile({ cwd: b.home, spec: planSpecPath(plan.slug) });
  const tasks = joinedTasks(plan, versions, from, file);
  // The places are those of the build's list, which has the parts one after the other.
  const order = buildOrder(plan);
  const joined = plan.parts.flatMap((p) => order.filter((t) => p.tasks.includes(t)));
  const said = settledTasks(saved);
  const settled = joined.flatMap((t, i) => {
    const s = said[order.indexOf(t) + 1];
    return s ? [[from + i + 1, s] as const] : [];
  });
  return {
    ...(settled.length && { settled: Object.fromEntries(settled) }),
    features: plan.parts.map((p, i) => ({ id: p.id, name: p.name, text: p.notice, tasks: tasks[i] })),
    ...(screens.length && { screens, design: plan.slug }),
  };
}

// The build ticks the tasks in its own spec, so in this one they no longer look open.
export function closeSpec(home: string, slug: string) {
  const text = readSpec(home, slug);
  if (text !== null) writeIn(home, '.mekk/specs', `${slug}.md`, withoutBoxes(text));
}
