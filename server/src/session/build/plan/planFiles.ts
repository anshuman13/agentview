import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { buildOrder, decisionsOf, morePrompt, planScreens, type Plan } from '../../../../../shared/build/plan/plan.js';
import { planSpecPath, unticked } from '../../../../../shared/build/plan/spec.js';
import { unsentWait } from '../../../../../shared/build/comments.js';
import { DESIGN_DIR, designDir, MAX_DESIGN_BYTES } from '../../../../../shared/build/design.js';
import type { BuildPlan, BuildPlanScreen, ChatEvent } from '../../../../../shared/protocol.js';
import { beforeNight } from './before.js';
import { onDisk } from '../../../workspace/mekk.js';
import {
  changedVersion,
  readIn,
  readState,
  versionFiles,
  versionView,
  writeIn,
  type SavedDesign,
} from '../design/designFiles.js';

// A plan lives in the folder of its design, .mekk/designs/<slug>: plan.json beside the state.json of the design step,
// which keeps its versions and notes. The server writes both. The spec is made from the plan.

const PLAN_FILE = 'plan.json';

export type SavedPlan = {
  // The first session of the chat it belongs to.
  chat: string;
  at: number;
  plan: Plan;
  // A hash of the spec as it was written.
  spec: string;
  // The drawing each screen was approved or shown with.
  drawn: Record<string, { version: number; hash: string }>;
  // The copies of the pictures of the screens as they are today.
  now: Record<string, string>;
  // The options you picked that the plan does not have yet, by choice.
  picked: Record<string, string>;
  // You asked for a change and the plan was not written since.
  asked?: boolean;
  approved?: { rev: string; at: number };
  // Its parts become features of the build that goes on in the chat then.
  joins?: boolean;
  started?: number;
  // When the chat said that this plan is ready, at the end of the turn that wrote it.
  said?: number;
  // How its build runs, from the /build line that asked for the plan.
  // more: what to look for, or true for what the plan suggests.
  how?: { until?: number; more?: string | true; auto?: boolean; helpers?: number };
  // What you answered before the night, by the id of the question.
  settled?: Record<string, string>;
  // The build whose search wrote it. It shows there, and is no plan of the chat until you start or change it.
  found?: string;
  // Its parts were added to that build.
  joined?: true;
};

export const hashOf = (data: string | Buffer) => createHash('sha256').update(data).digest('hex').slice(0, 16);
export const specHash = (text: string) => hashOf(unticked(text));

// Everything Build all approves.
export const revOf = ({ plan, spec, drawn }: SavedPlan) => hashOf(JSON.stringify([plan, spec, drawn]));

export function readPlan(cwd: string, slug: string): SavedPlan | null {
  const got = readIn(cwd, designDir(slug), PLAN_FILE, MAX_DESIGN_BYTES);
  if ('problem' in got) return null;
  try {
    const s = JSON.parse(got.data.toString('utf8')) as SavedPlan | null;
    return s?.plan?.parts && s.plan.choices && s.drawn && s.now && s.picked ? s : null;
  } catch {
    return null;
  }
}

export const writePlanFile = (cwd: string, saved: SavedPlan) =>
  writeIn(cwd, designDir(saved.plan.slug), PLAN_FILE, `${JSON.stringify(saved, null, 2)}\n`);

export function readSpec(cwd: string, slug: string) {
  const rel = planSpecPath(slug);
  const got = readIn(cwd, path.dirname(rel), path.basename(rel), MAX_DESIGN_BYTES);
  return 'data' in got ? got.data.toString('utf8') : null;
}

function allPlans(cwd: string) {
  let slugs: string[] = [];
  try {
    slugs = readdirSync(onDisk(path.join(cwd, DESIGN_DIR)));
  } catch {
    // The project has no designs.
  }
  return slugs.flatMap((slug) => readPlan(cwd, slug) ?? []);
}

// The plans of the chat with one of these sessions, the one written last first.
export const plansOf = (cwd: string, sessions: (string | null | undefined)[]) =>
  allPlans(cwd)
    .filter((s) => sessions.includes(s.chat) && (!s.found || s.started))
    .sort((a, b) => b.at - a.at);
export const newestPlan = (cwd: string, sessions: (string | null | undefined)[]) => plansOf(cwd, sessions)[0] ?? null;

// Whether you never started a build with this check command in this project.
export const newCheck = (cwd: string, { check }: Plan) =>
  check !== null && !allPlans(cwd).some((s) => s.started && s.plan.check === check);

// The line of the chat that opens the plan. Its id is made like those of a build: "<slug>:plan:<when>".
export const readyLine = ({ plan, said }: SavedPlan): Extract<ChatEvent, { kind: 'system' }>[] =>
  said ? [{ id: `${plan.slug}:plan:${said}`, kind: 'system', text: 'The plan is ready', at: said }] : [];

// It waits for you to press Build all.
export const isReady = ({ said, started, picked }: SavedPlan) =>
  Boolean(said) && !started && !Object.keys(picked).length;

// What no longer is as the plan was written: a file someone changed by itself is not what you saw.
export function outside(cwd: string, { plan, spec, drawn }: SavedPlan) {
  const text = readSpec(cwd, plan.slug);
  if (text === null) return 'The spec of this plan is gone';
  if (specHash(text) !== spec) return 'The spec was changed without the plan';
  const files = versionFiles(cwd, plan.slug);
  const changed = planScreens(plan).find(({ id }) => {
    const version = drawn[id]?.version ?? 0;
    return (
      files.some((f) => f.id === id && f.version > version) ||
      (version > 0 && changedVersion(cwd, plan.slug, id, version) !== null)
    );
  });
  return changed ? `The drawing of ${changed.name} is being changed` : null;
}

// Your notes on the drawings of the plan that are not sent.
export function unsentNotes(cwd: string, { plan, drawn }: SavedPlan) {
  const notes = readState(cwd, plan.slug)?.notes.filter((n) => drawn[n.screen]?.version === n.version) ?? [];
  return unsentWait(notes.flatMap((n) => n.notes).length, 'note');
}

export function waitsFor(cwd: string, saved: SavedPlan) {
  const open = saved.plan.choices.find((c) => saved.picked[c.id]);
  if (open) return `"${saved.picked[open.id]}" is not in the plan yet`;
  return unsentNotes(cwd, saved) ?? outside(cwd, saved);
}

export const isApproved = (cwd: string, saved: SavedPlan) =>
  saved.approved?.rev === revOf(saved) && !waitsFor(cwd, saved);

function screenView(
  cwd: string,
  saved: SavedPlan,
  state: SavedDesign | null,
  screen: Plan['parts'][number]['screens'][number],
): BuildPlanScreen {
  const { now: _, ...rest } = screen;
  const { id } = screen;
  const own = <T extends { screen: string }>(list: T[] = []) => list.filter((x) => x.screen === id);
  return {
    ...rest,
    ...(saved.now[id] && { now: saved.now[id] }),
    ...(saved.drawn[id] && { version: saved.drawn[id].version }),
    versions: own(state?.versions).map((v) => versionView(cwd, saved.plan.slug, v)),
    notes: own(state?.notes).map(({ version, notes }) => ({ version, notes })),
    ...(state?.pictures[id] && { picture: state.pictures[id] }),
  };
}

export function planView(cwd: string, saved: SavedPlan): BuildPlan {
  const { details: _, parts, decisions: _own, choices, ...plan } = saved.plan;
  const order = buildOrder(saved.plan);
  const state = readState(cwd, plan.slug);
  // A build that runs changes the spec itself.
  const waits = saved.started ? null : waitsFor(cwd, saved);
  return {
    ...plan,
    at: saved.at,
    rev: revOf(saved),
    spec: planSpecPath(plan.slug),
    parts: parts.map((p) => ({
      ...p,
      screens: p.screens.map((s) => screenView(cwd, saved, state, s)),
      tasks: p.tasks.map((t) => ({ ...t, n: order.findIndex((o) => o.id === t.id) + 1 })),
    })),
    decisions: decisionsOf(saved.plan),
    choices: choices.map((c) => ({ ...c, ...(saved.picked[c.id] && { asked: saved.picked[c.id] }) })),
    more: morePrompt(saved.plan),
    tasks: order.length,
    before: beforeNight(saved, newCheck(cwd, saved.plan)),
    ...(!saved.started && newCheck(cwd, saved.plan) && { newCheck: true }),
    ...(waits && { waits }),
    ...((saved.started || isApproved(cwd, saved)) && { approved: true }),
    ...(saved.started && { started: true }),
  };
}
