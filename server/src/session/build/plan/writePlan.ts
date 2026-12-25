import path from 'node:path';
import {
  parsePlan,
  patchPlan,
  planScreens,
  planTasks,
  type Plan,
  type PlanScreen,
} from '../../../../../shared/build/plan/plan.js';
import { planSpec, planSpecPath } from '../../../../../shared/build/plan/spec.js';
import { designDir, designMeta, versionPath } from '../../../../../shared/build/design.js';
import type { Fields } from '../../../../../shared/build/fields.js';
import { plural } from '../../../../../shared/util.js';
import {
  copyNow,
  copyReference,
  keepVersion,
  problemOf,
  readState,
  readVersion,
  versionFiles,
  writeIn,
  writeState,
  type SavedDesign,
  type SavedVersion,
} from '../design/designFiles.js';
import { hashOf, readPlan, readSpec, specHash, writePlanFile, type SavedPlan } from './planFiles.js';

// write_plan: takes in the plan with its drawings and writes the spec from it. Everything is checked before the plan,
// the spec or the state is written, so a refused plan leaves the last one as it was.

// The `run` of a design that belongs to a plan.
const RUN = 'plan';

type Drawing = { screen: PlanScreen; version: number; data: Buffer; saved: SavedVersion };

const refuse = (why: string): never => {
  throw new Error(`Plan not written: ${why}`);
};

function readDrawings(cwd: string, plan: Plan, before: SavedDesign | null) {
  const files = versionFiles(cwd, plan.slug);
  return planScreens(plan).flatMap((screen): Drawing[] => {
    const version = Math.max(0, ...files.filter((f) => f.id === screen.id).map((f) => f.version));
    const file = versionPath(plan.slug, screen.id, version || 1);
    if (!version) {
      if (screen.change === 'small') return [];
      return refuse(`the screen "${screen.id}" has no drawing. Draw it in ${file}, then call write_plan again.`);
    }
    const got = readVersion(cwd, plan.slug, screen.id, version);
    if ('problem' in got) return refuse(`${file}: ${problemOf(got.problem)}.`);
    const html = got.data.toString('utf8');
    if (!/<html[\s>]/i.test(html)) return refuse(`${file} is not an HTML file with an <html> tag.`);
    const old = before?.versions.find((v) => v.screen === screen.id && v.version === version);
    const at = old ? Math.max(old.at, got.at) : got.at;
    return [{ screen, version, data: got.data, saved: { screen: screen.id, version, at, ...designMeta(html) } }];
  });
}

// Each new or changed drawing is gone over once more to take parts out, and the call says what went.
function checkCut(cut: unknown, old: SavedPlan | null, drawings: Drawing[]) {
  const said = new Set(
    (Array.isArray(cut) ? (cut as { screen?: unknown; out?: unknown }[]) : [])
      .filter((c) => typeof c?.out === 'string' && c.out.trim())
      .map((c) => c.screen),
  );
  const missing = drawings
    .filter((d) => old?.drawn[d.screen.id]?.hash !== hashOf(d.data) && !said.has(d.screen.id))
    .map((d) => d.screen.id);
  if (missing.length)
    refuse(
      `cut these drawings down first: ${missing.join(', ')}. Go over each part of the filled state and ask what the user does with it now. Take out what has no answer: counts, older or finished things, explanations, what another page shows. Change the file, then call write_plan again with "cut" saying per screen what you took out, or why nothing could go.`,
    );
}

// You are asked before the plan is written, so a new one has decisions and no choices.
function checkDecisions(input: Fields, plan: Plan, old: SavedPlan | null) {
  if (!old && input.decisions === undefined)
    refuse(
      'decisions is missing. Send each thing you decided by yourself, or an empty list, and call write_plan again.',
    );
  const added = plan.choices.find((c) => !old?.plan.choices.some((o) => o.id === c.id));
  if (added)
    refuse(
      `"${added.id}" is a new choice. Ask the user in the chat, or send it in decisions when you decided it yourself.`,
    );
}

// What you picked in the app has to be in the plan, and in each drawing that shows it.
function checkChoices(plan: Plan, old: SavedPlan | null, drawings: Drawing[]) {
  for (const [id, option] of Object.entries(old?.picked ?? {})) {
    const choice = plan.choices.find((c) => c.id === id);
    if (choice?.pick !== option)
      refuse(
        `the user picked "${option}" for the choice "${id}". Send that choice with this pick, and what it changes.`,
      );
  }
  for (const c of changedPicks(plan, old)) {
    const same = c.shows.find((id) => {
      const d = drawings.find((x) => x.screen.id === id);
      return d && old?.drawn[id]?.hash === hashOf(d.data);
    });
    const drawing = drawings.find((d) => d.screen.id === same);
    if (drawing)
      refuse(
        `the drawing of "${drawing.screen.id}" shows the choice "${c.id}" but still has the old pick. Change ${versionPath(plan.slug, drawing.screen.id, drawing.version)}, then call write_plan again.`,
      );
  }
}

function changedPicks(plan: Plan, old: SavedPlan | null) {
  return plan.choices.flatMap((c) => {
    const was = old?.plan.choices.find((o) => o.id === c.id);
    // A screen that showed the choice before still has to follow it.
    return was && was.pick !== c.pick ? [{ ...c, was: was.pick, shows: [...new Set([...was.shows, ...c.shows])] }] : [];
  });
}

function checkPlace(cwd: string, slug: string, chat: string, old: SavedPlan | null, replace: boolean) {
  if (old?.started)
    refuse(
      `the build of "${slug}" has started. To change what a task that has not started is told, edit ${planSpecPath(slug)}: each task reads it when it starts. Leave the order of the tasks and what is done as they are. Use another slug for a new plan.`,
    );
  if (old && old.chat !== chat) refuse(`"${slug}" is the plan of another chat. Use another slug.`);
  const state = readState(cwd, slug);
  if (!old && state && state.run !== RUN) refuse(`"${slug}" is the design of another build. Use another slug.`);
  const spec = readSpec(cwd, slug);
  if (spec === null) return;
  const file = planSpecPath(slug);
  if (!old && !state) refuse(`${file} exists and has no plan. Use another slug.`);
  if (old && !replace && specHash(spec) !== old.spec)
    refuse(
      `${file} was edited outside the plan, and this call would replace it. Read it, put what has to stay in the plan, and call again with replace_spec true.`,
    );
}

// The picture may be gone by a later change of the plan, and then its copy stays.
function copyPictures(cwd: string, plan: Plan, old: SavedPlan | null, before: SavedDesign | null) {
  const now: Record<string, string> = {};
  const pictures: Record<string, string> = {};
  for (const { id, now: today, reference } of planScreens(plan)) {
    const last = old && planScreens(old.plan).find((s) => s.id === id);
    const wrong = (what: string, file: string) =>
      refuse(`the ${what} of "${id}", ${file}, is not a PNG, JPEG or WebP picture inside this project.`);
    const nowBefore = last?.now === today ? old?.now[id] : undefined;
    if (today) now[id] = copyNow(cwd, plan.slug, id, today) ?? nowBefore ?? wrong('"now" picture', today);
    const image = last?.reference?.image === reference?.image ? before?.pictures[id] : undefined;
    if (reference)
      pictures[id] = copyReference(cwd, plan.slug, id, reference.image) ?? image ?? wrong('reference', reference.image);
  }
  return { now, pictures };
}

// The same state.json as the design step has, so its files, notes and Compare work for a plan too.
function designState(plan: Plan, before: SavedDesign | null, drawings: Drawing[], pictures: Record<string, string>) {
  const has = (v: { screen: string; version: number }) =>
    drawings.some((d) => d.screen.id === v.screen && d.version >= v.version);
  const older = (before?.versions ?? []).filter(
    (v) => has(v) && !drawings.some((d) => d.screen.id === v.screen && d.version === v.version),
  );
  return {
    run: RUN,
    list: { title: plan.title, screens: planScreens(plan).map(({ now: _, ...screen }) => screen) },
    listed: true,
    reason: '',
    draw: drawings.map((d) => d.screen.id),
    versions: [...older, ...drawings.map((d) => d.saved)].sort((a, b) => a.version - b.version),
    before: {},
    approved: {},
    unseen: [],
    notes: (before?.notes ?? []).filter(has),
    rounds: 0,
    pictures,
  } satisfies SavedDesign;
}

// What the agent has to look at once more, because no rule can tell whether it is right.
function reply(plan: Plan, old: SavedPlan | null, drawings: Drawing[]) {
  const same = drawings.filter((d) => old?.drawn[d.screen.id]?.hash === hashOf(d.data)).map((d) => d.screen.name);
  const stale = changedPicks(plan, old).flatMap((c) => {
    const texts = [...plan.parts.map((p) => ({ at: `the part "${p.id}"`, p })), { at: 'details', p: plan.details }];
    const found = texts.filter(({ p }) => JSON.stringify(p).toLowerCase().includes(c.was.toLowerCase()));
    return found.length
      ? [`"${c.was}" is no longer picked, but still stands in ${found.map((f) => f.at).join(', ')}.`]
      : [];
  });
  return [
    `Plan written: ${plural(plan.parts.length, 'part')}, ${plural(planTasks(plan).length, 'task')}. The spec ${planSpecPath(plan.slug)} is made from it: change it only with write_plan.`,
    ...(same.length ? [`Drawings that did not change: ${same.join(', ')}.`] : []),
    ...(stale.length ? [...stale, 'If that is wrong, call write_plan again with those pieces.'] : []),
    'When your turn ends the chat shows a line that opens the plan, and the user starts it with Build all. Do not start it yourself. End your turn with one sentence on what it builds.',
  ].join(' ');
}

export function writePlan(o: {
  cwd: string;
  chat: string;
  input: Fields;
  at?: number;
  how?: SavedPlan['how'];
  found?: string;
}) {
  const { cwd, chat } = o;
  const { replace_spec: replace, cut, add_to_build: add, ...input } = o.input;
  const slug = typeof input.slug === 'string' ? input.slug : '';
  const old = readPlan(cwd, slug);
  const how = o.how ?? old?.how;
  const joins = typeof add === 'boolean' ? add : old?.joins;
  if (slug) checkPlace(cwd, slug, chat, old, replace === true);
  const parsed = parsePlan(JSON.stringify(old ? patchPlan(old.plan, input) : input));
  if ('problem' in parsed) return refuse(`${parsed.problem}. Correct it and call write_plan again.`);
  const { plan } = parsed;
  const before = readState(cwd, slug);
  const drawings = readDrawings(cwd, plan, before);
  checkDecisions(input, plan, old);
  checkChoices(plan, old, drawings);
  checkCut(cut, old, drawings);
  const spec = planSpec(plan, Object.fromEntries(drawings.map((d) => [d.screen.id, d.version])));
  if ('problem' in spec) return refuse(`${spec.problem}.`);

  const { now, pictures } = copyPictures(cwd, plan, old, before);
  for (const d of drawings) keepVersion(cwd, slug, d.screen.id, d.version, d.data);
  writeState(cwd, slug, designState(plan, before, drawings, pictures));
  writeIn(cwd, path.dirname(planSpecPath(slug)), `${slug}.md`, spec.text);
  const saved: SavedPlan = {
    chat,
    at: Math.max(o.at ?? Date.now(), (old?.at ?? 0) + 1),
    plan,
    spec: specHash(spec.text),
    drawn: Object.fromEntries(drawings.map((d) => [d.screen.id, { version: d.version, hash: hashOf(d.data) }])),
    now,
    picked: {},
    ...(how && { how }),
    ...(joins && { joins }),
    ...(old?.settled && { settled: old.settled }),
    ...(o.found && { found: o.found }),
  };
  writePlanFile(cwd, saved);
  return { saved, reply: `${reply(plan, old, drawings)} Drawings are in ${designDir(slug)}.` };
}
