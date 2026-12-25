import type { BuildResult } from '../../../../../shared/protocol.js';
import { featureOfScreen, featuresOf, isRemoved, madeOf, stepsOf } from './features.js';
import { whyNot } from './notBuilt.js';
import { changedNothing } from './problems.js';
import type { EngineBuild } from './runner.js';
import type { EngineTask } from './types.js';

// What a build ended with. The recap's words are used where they still fit, and what the state knows is never left out.

const lastOf = (b: EngineBuild, kind: EngineTask['kind']) =>
  b.build.steps?.filter((s) => s.kind === kind && s.step === 'done').at(-1);

export const leftTasks = (b: EngineBuild) =>
  b.build.tasks
    .filter((t) => t.step !== 'done' && !t.more)
    .map((t) => ({ task: t.n, title: t.text, detail: whyNot(b.build, t) }));

function checkOf(b: EngineBuild): BuildResult['check'] {
  const { command } = b.build.check;
  const { result = 'none' } = lastOf(b, 'check')?.out ?? {};
  return { result, ...(command && { command }) };
}

// The features that were built and not reviewed, with why.
function notReviewed(b: EngineBuild) {
  if (!b.build.final) return [];
  return featuresOf(b).flatMap((f) => {
    const reviews = stepsOf(b.build, f.id, 'review').filter((s) => s.step === 'done');
    const why = reviews.at(-1)?.out?.problem;
    if (!madeOf(b.build, f).length || (reviews.length && !why)) return [];
    return [`${f.name || 'The whole change'} was not reviewed${why ? `: ${why}` : ''}`];
  });
}

function notChecked(b: EngineBuild, check: BuildResult['check']) {
  const { final, screens = [] } = b.build;
  const why = lastOf(b, 'check')?.out?.problem;
  const none = check.command ? `The check command did not run${why ? `: ${why}` : ''}` : 'There is no check command';
  const half = screens.filter((s) => s.version && s.shot && s.compared?.problem);
  const skipped = b.build.capped
    ? screens.filter((s) => s.version && s.shot && !s.compared && !s.accepted && !s.back)
    : [];
  const unseen = screens.filter((s) => s.tasks.some((n) => b.build.tasks[n - 1]?.step === 'done') && !s.shot);
  return [
    ...(final && check.result === 'none' ? [none] : []),
    ...notReviewed(b),
    ...half.map((s) => `Not all of ${s.name} was compared with its drawing: ${s.compared?.problem}`),
    ...skipped.map((s) => `${s.name} was not compared with its drawing`),
    ...unseen.map((s) => `${s.name} has no picture${s.compared?.problem ? `: ${s.compared.problem}` : ''}`),
  ];
}

// What the state knows without the recap.
export function factsOf(b: EngineBuild) {
  const check = checkOf(b);
  const done = new Set(b.build.tasks.filter((t) => t.step === 'done').map((t) => t.text));
  const gone = new Set(b.build.features.filter(isRemoved).map((f) => f.id));
  const reviews = (b.build.steps ?? []).flatMap((s) =>
    s.kind === 'review' && s.out && !gone.has(s.feature ?? '') ? [s.out] : [],
  );
  const known = notChecked(b, check);
  // What still differs from its drawing after the build had it fixed.
  const differ = (b.build.screens ?? []).flatMap((s) =>
    s.accepted || isRemoved(featureOfScreen(b.build, s))
      ? []
      : (s.compared?.differences ?? []).map((d) => ({ text: `${s.name}: ${d.text}`, serious: false })),
  );
  return {
    check,
    known,
    unchecked: [...known, ...reviews.flatMap((r) => r.unchecked ?? [])],
    checked: [...new Set(reviews.flatMap((r) => r.checked ?? []))].join(' '),
    findings: [
      ...reviews
        .flatMap((r) => r.findings ?? [])
        .filter((f) => !f.left && (!f.task || !done.has(f.task) || changedNothing(b.build, f.task)))
        .map(({ text, serious }) => ({ text, serious })),
      ...differ,
    ],
  };
}

// You left it out after the recap was written.
function outSince(b: EngineBuild, task: number) {
  const said = lastOf(b, 'recap')?.tries.at(-1)?.start ?? 0;
  return b.build.history.some((h) => h.task === task && h.did === `Set task ${task} aside` && h.at > said);
}

// Work the build found by itself. What you left out or removed has no words of what it does.
function foundOf(b: EngineBuild, parts: BuildResult['parts']): BuildResult['found'] {
  return b.build.features.flatMap(({ id, name, text, found }): BuildResult['found'] => {
    if (!found) return [];
    const { why, plan, out } = found;
    if (out) return [{ id, name, why, state: 'aside', ...(plan && { plan }) }];
    if (plan) return [{ id, name, why, state: 'plan', plan, ...(text && { now: text }) }];
    return parts.filter((p) => p.id === id).map((p) => ({ ...p, why }));
  });
}

export function resultOf(b: EngineBuild): BuildResult {
  const recap = lastOf(b, 'recap')?.out;
  const { check, known, unchecked, checked, findings } = factsOf(b);
  const left = leftTasks(b);
  // The recap may be about a task that has been done since.
  const said = (recap?.left ?? []).filter(
    (l) => l.task === undefined || (left.some((x) => x.task === l.task) && !outSince(b, l.task)),
  );
  const parts = featuresOf(b).flatMap(({ id, name, tasks }): BuildResult['parts'] => {
    const own = b.build.tasks.filter((t) => tasks.includes(t.n) && !t.more);
    if (!own.length) return [];
    const done = own.filter((t) => t.step === 'done');
    const words = recap?.parts?.find((p) => p.id === id);
    const now = words?.now ?? done.flatMap((t) => t.works ?? []).join(' ');
    const state = done.length === own.length ? 'done' : done.length ? 'partly' : 'aside';
    return [{ id, name, state, ...(now && { now }), ...(words?.try && { try: words.try }) }];
  });
  const byItself = new Set(b.build.features.flatMap((f) => (f.found ? [f.id] : [])));
  return {
    parts: parts.filter((p) => !byItself.has(p.id)),
    found: foundOf(b, parts),
    left: [
      ...said.map((l) => ({ title: l.title, ...(l.detail && { detail: l.detail }), ...(l.task && { task: l.task }) })),
      ...left.filter((l) => !said.some((s) => s.task === l.task)),
    ],
    check,
    ...(checked && { checked }),
    unchecked: recap?.unchecked ? [...known, ...recap.unchecked.filter((u) => !known.includes(u))] : unchecked,
    findings,
  };
}
