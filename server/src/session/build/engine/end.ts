import { STEP_FROM } from '../../../../../shared/build/build.js';
import { withFixes } from '../fixes.js';
import type { ComparedScreen } from '../../../../../shared/build/design.js';
import type { StepKind } from '../../../../../shared/protocol.js';
import { plural } from '../../../../../shared/util.js';
import { closing, endTry, newTask, note, stopAgent, titleOf, type Draft } from './draft.js';
import { laterOf } from './features.js';
import type { Adding, Build, EngineFeature, EngineScreen, EngineTask, Needs, NewTask, StepOut } from './types.js';

// The end of a build, once its tasks are over: the check command, a review of the whole change, Compare for the built
// screens and a recap. Each is one step with an agent session of its own, apart from the check. What a step finds becomes
// tasks, and after those only the steps that are no longer up to date run again.

type Next = Pick<EngineTask, 'seen'> & { kind: StepKind; due?: string[] };

// The tasks this build worked on itself.
const made = (b: Build) => b.tasks.filter((t) => t.step === 'done' && t.tries.length);

// The screens that were built and still have to be looked at. One without a drawing only needs a picture.
const dueScreens = (b: Build) =>
  (b.screens ?? []).filter(
    (s) =>
      !s.compared &&
      !s.accepted &&
      !s.back &&
      (s.version || (b.final && !s.shot)) &&
      made(b).some((t) => s.tasks.includes(t.n)),
  );

// full: the weekly usage is at the cap, which leaves only the recap.
export function nextStep(b: Build, full = false): Next | null {
  const done = made(b);
  if (!done.length) return null;
  const seen = done.map((t) => t.n);
  const old = (kind: StepKind, t: EngineTask) => b.steps?.some((s) => s.kind === kind && s.seen?.includes(t.n));
  const last = (kind: StepKind) => b.steps?.filter((s) => s.kind === kind).at(-1)?.seen;
  const stale = (kind: StepKind) => seen.some((n) => !last(kind)?.includes(n));
  const recap = b.final && stale('recap') ? { kind: 'recap' as const, seen } : null;
  if (full) return recap;
  if (b.final && b.check.command && stale('check')) return { kind: 'check', seen };
  // What the review itself asked for, and a screen that went back, has been looked at already.
  if (b.final && done.some((t) => t.commits.length && !t.fix && !old('review', t))) return { kind: 'review', seen };
  const due = dueScreens(b).map((s) => s.id);
  if (due.length) return { kind: 'compare', seen, due };
  return recap;
}

export function openStep(d: Draft, { kind, seen, due }: Next) {
  d.b.steps ??= [];
  const n = STEP_FROM + d.b.steps.length + 1;
  const t: EngineTask = { ...newTask(n, { text: titleOf({ n, kind }), files: [] }), kind, seen, ...(due && { due }) };
  d.b.steps.push(t);
  if (kind === 'check') {
    t.step = 'ready';
    d.b.queue.push(n);
  }
  return t;
}

function add(
  d: Draft,
  item: Omit<Extract<Adding, { text: string }>, 'id'> | Omit<Extract<Adding, { screen: string }>, 'id'>,
) {
  d.b.adding ??= [];
  d.b.adding.push({ ...item, id: ++d.b.says });
}

// Takes in what a step gave, and asks for the tasks that follow from it. Past the stop time or the weekly cap there are none.
export function endStep(d: Draft, t: EngineTask, out: StepOut, screens: ComparedScreen[] = []) {
  Object.assign(t, { step: 'done', out });
  t.needs = t.resume = t.waitUntil = undefined;
  t.owed = [];
  endTry(d, t, 'done');
  stopAgent(d, t);
  note(d, out.problem ? `${titleOf(t)} gave no result` : `${titleOf(t)} is done`, out.problem ?? gave(t, screens), t.n);
  if (t.kind === 'check' || t.kind === 'review') fixes(d, t, out);
  if (t.kind === 'compare') compared(d, t, out, screens);
}

function gave({ kind, out }: EngineTask, screens: ComparedScreen[]) {
  if (kind === 'check') return out?.result === 'none' ? 'The command did not run' : `The command ${out?.result}`;
  if (kind === 'review') return plural(out?.findings?.length ?? 0, 'problem');
  if (kind !== 'compare') return '';
  return `${plural(screens.flatMap((s) => s.differences).length, 'difference')} on ${plural(screens.length, 'screen')}`;
}

function fixes(d: Draft, t: EngineTask, out: StepOut) {
  // A check that fails again after its task is for you to look at.
  const again = d.b.steps?.some((s) => s !== t && s.kind === t.kind && s.out?.result === 'failed');
  if (closing(d) || again) return;
  const { check, tasks } = withFixes(out.result ?? 'none', out.findings ?? [], d.b.check.command);
  if (out.findings) out.findings = check.findings;
  for (const text of tasks) add(d, { text, files: [] });
}

function lookedAt(d: Draft, t: EngineTask, s: EngineScreen, got: ComparedScreen) {
  s.compared = { differences: got.differences, ...(got.problem && { problem: got.problem }) };
  if (got.pictures.length) s.shot = { at: d.at, task: t.n, pictures: got.pictures };
}

function compared(d: Draft, t: EngineTask, { problem }: StepOut, found: ComparedScreen[]) {
  for (const s of d.b.screens ?? []) {
    // You may have answered it meanwhile.
    if (!t.due?.includes(s.id) || s.back) continue;
    lookedAt(d, t, s, found.find((f) => f.id === s.id) ?? { id: s.id, pictures: [], differences: [], problem });
  }
  if (!d.b.auto || d.b.selfBack || closing(d)) return;
  d.b.selfBack = true;
  for (const s of d.b.screens ?? []) if (s.compared?.differences.length && !s.accepted) goBack(d, s, '');
}

// The build has reached its end and you have not answered: Good or Send back.
export const waitsForAnswer = ({ status }: Build, s: EngineScreen) =>
  Boolean(
    (status === 'done' || (s.asks && status !== 'stopped')) &&
      s.version &&
      (s.shot || s.compared) &&
      !s.accepted &&
      !s.back,
  );

// It is not the screen anymore that Compare or you looked at.
export function lookAgain(s: EngineScreen) {
  s.compared = s.accepted = s.asks = undefined;
}

export function goBack(d: Draft, s: EngineScreen, text: string) {
  const files = d.b.tasks.filter((t) => s.tasks.includes(t.n)).flatMap((t) => t.files);
  s.round = (s.round ?? 0) + 1;
  add(d, {
    screen: s.id,
    note: text,
    round: s.round,
    differences: s.compared?.differences ?? [],
    files: [...new Set(files)],
  });
  s.back = { note: text };
  lookAgain(s);
}

// A step never waits for you, apart from a check that only you can clear: without a result the build goes on and says so.
export function block(d: Draft, t: EngineTask, needs: Needs) {
  if (t.kind && (t.kind !== 'check' || d.b.auto))
    return endStep(d, t, { problem: needs.text, ...(t.kind === 'check' && { result: 'none' }) });
  t.step = 'blocked';
  t.needs = needs;
  t.resume = t.waitUntil = undefined;
  note(d, `${titleOf(t)} needs you`, needs.text, t.n);
  if (!d.b.auto) d.commands.push({ kind: 'needs_you', task: t.n, needs });
}

// Adds a task at the end of the list, to its feature and to the screens it changes.
export function pushTask(d: Draft, task: NewTask, feature: EngineFeature = laterOf(d.b)) {
  const t = newTask(d.b.tasks.length + 1, task);
  d.b.tasks.push(t);
  feature.tasks.push(t.n);
  const names = task.screens?.map((s) => s.toLowerCase()) ?? [];
  for (const s of d.b.screens ?? []) if (names.includes(s.name.toLowerCase())) s.tasks.push(t.n);
  return t;
}

// The task is merged, so its screen is no longer what you or Compare looked at, unless it handed in the new one.
export function screensChanged(d: Draft, t: EngineTask) {
  for (const s of d.b.screens ?? []) {
    if (!s.tasks.includes(t.n) || s.shot?.task === t.n) continue;
    lookAgain(s);
    // The picture you sent back never stands for the new screen.
    if (s.back?.task === t.n) s.shot = undefined;
  }
  for (const s of d.b.screens ?? []) if (s.back?.task === t.n) s.back = undefined;
}
