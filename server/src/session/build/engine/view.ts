import path from 'node:path';
import { BLOCKED, PAUSED_BY_YOU, WAITING_RESET } from '../../../../../shared/build/build.js';
import type { BuildFlow, FlowTask } from '../../../../../shared/build/flow.js';
import { versionFile } from '../../../../../shared/build/design.js';
import type {
  BuildScreen,
  BuildStep,
  BuildSummary,
  BuildTask,
  BuildTry,
  BuildView,
  ChatEvent,
  ChatRun,
  PendingRequest,
  Round,
} from '../../../../../shared/protocol.js';
import { inside } from '../../../../../shared/util.js';
import { firstSentence, STOPPED_BY_YOU } from '../runs.js';
import { beforePictures } from '../design/designFiles.js';
import { asking, cappedAt, everyTask, nameOf, titleOf, underway } from './draft.js';
import {
  comingUp,
  featureOfScreen,
  featuresOf,
  isRemoved,
  LATER,
  mayAfterStop,
  stateOf as featureState,
} from './features.js';
import { nightOf, whyNight } from './night.js';
import { featureNotBuilt, taskNotBuilt, type Limits } from './notBuilt.js';
import { homeOf, problemsOf } from './problems.js';
import { questionsOf } from './questions.js';
import { resultOf } from './result.js';
import type { EngineBuild } from './runner.js';
import { baseOf } from './lane/trees.js';
import { ASKS, type EngineScreen, type EngineTask } from './types.js';

// What clients see of a build on the engine: the run record and task list today's apps read, and the build's own page.

// From the chat's folder, also when the build has it from the project of its worktree.
const specOf = (b: EngineBuild) =>
  path.isAbsolute(b.spec) && inside(b.spec, b.home) ? path.relative(b.home, b.spec) : b.spec;

export const isOver = (b: EngineBuild) => b.build.status === 'done' || b.build.status === 'stopped';
const doneOf = (b: EngineBuild) => b.build.tasks.filter((t) => t.step === 'done').length;
const tally = (b: EngineBuild) => `${doneOf(b)} of ${b.build.tasks.length}`;
const runs = (b: EngineBuild) =>
  isOver(b) ? [] : b.build.tasks.filter((t) => t.step === 'build' || t.step === 'ready');
// One that waits for your permission comes after one that works.
const stepNow = ({ build }: EngineBuild) => {
  const now = build.steps?.filter(underway) ?? [];
  return now.find((t) => !asking(t)) ?? now[0];
};
// Without approval a blocked task waits for nobody, but the check command always does.
const waitsForYou = (b: EngineBuild) =>
  !isOver(b) && (Boolean(b.build.ask) || (!b.build.auto && everyTask(b.build).some((t) => t.step === 'blocked')));

export const WAITS = 'Waits for the build before it';

function stateOf(b: EngineBuild): Pick<ChatRun, 'state' | 'why' | 'nextAt'> {
  const { status, hold, capped } = b.build;
  if (status === 'stopped') return { state: 'done', why: STOPPED_BY_YOU, nextAt: null };
  if (status === 'done')
    return { state: 'done', why: `${capped ? `${cappedAt(capped)}: ` : ''}${tally(b)} done`, nextAt: null };
  if (status === 'waiting') return { state: 'paused', why: WAITS, nextAt: null };
  if (status === 'paused') return { state: 'paused', why: PAUSED_BY_YOU, nextAt: null };
  if (waitsForYou(b) && ((!runs(b).length && !stepNow(b)) || b.build.ask))
    return { state: 'paused', why: BLOCKED, nextAt: null };
  if (hold && !everyTask(b.build).some((t) => t.agent === 'on'))
    return { state: 'paused', why: WAITING_RESET, nextAt: hold };
  return { state: 'running', why: status === 'pausing' ? 'Pausing after this task' : '', nextAt: null };
}

// The history as the rounds of a run: what each task said when it was done, and what a blocked one asks.
function rounds(b: EngineBuild): Round[] {
  const { history, ask } = b.build;
  const at = (n: number) => history.filter((h) => h.task === n).at(-1)?.at ?? b.startedAt;
  const all = everyTask(b.build).flatMap((t): Omit<Round, 'n'>[] => {
    if (t.step === 'done' && t.summary)
      return [{ at: at(t.n), outcome: 'done', line: firstSentence(t.summary), task: t.text }];
    if (t.step === 'blocked')
      return [{ at: at(t.n), outcome: 'question', line: `${titleOf(t)}: ${t.needs?.text ?? ''}`, task: t.text }];
    return [];
  });
  const asked = ask ? [{ at: at(ask.task), outcome: 'question' as const, line: ask.needs.text }] : [];
  return [...all.sort((x, y) => x.at - y.at), ...asked].map((r, i) => ({ n: i + 1, ...r }));
}

export function runOf(b: EngineBuild) {
  const { build } = b;
  const base = baseOf(b);
  return {
    id: b.id,
    kind: 'build' as const,
    engine: true as const,
    title: `Build: ${b.title}`,
    what: specOf(b),
    cwd: b.home,
    spec: specOf(b),
    provider: b.provider,
    startedAt: b.startedAt,
    ...(base && { base }),
    endedAt: b.endedAt ?? null,
    phase: 'task' as const,
    round: 0,
    max: 0,
    progress: tally(b),
    task: (runs(b)[0] ?? stepNow(b) ?? build.tasks.find((t) => t.step !== 'done'))?.text,
    specAt: Math.max(build.history.at(-1)?.at ?? 0, ...(build.screens ?? []).map((s) => s.shot?.at ?? 0)) || undefined,
    until: build.until ?? null,
    ...(build.more && { more: true }),
    auto: Boolean(build.auto),
    pausing: build.status === 'pausing',
    setHelpers: b.helpers,
    asked: waitsForYou(b),
    rounds: rounds(b),
    ...stateOf(b),
  };
}

const taskState = (b: EngineBuild, t: EngineTask): BuildTask['state'] => {
  // A stop leaves the step of a task it cut off as it was.
  const cut = isOver(b) && (t.step === 'build' || t.step === 'ready');
  if (t.step === 'open' || cut) return 'waiting';
  if (t.step === 'build') return b.build.status === 'paused' ? 'paused' : 'building';
  if (t.step !== 'ready') return t.step;
  return b.build.lane?.task === t.n ? 'merging' : 'ready';
};

const FLOW: Record<BuildTask['state'], Pick<FlowTask, 'state' | 'step'>> = {
  waiting: { state: 'waiting' },
  building: { state: 'working', step: 'build' },
  paused: { state: 'working', step: 'build' },
  ready: { state: 'built' },
  merging: { state: 'working', step: 'merge' },
  blocked: { state: 'blocked' },
  aside: { state: 'blocked' },
  done: { state: 'merged' },
};

export function flowOf(b: EngineBuild): BuildFlow {
  const working = runs(b).map((t) => t.n);
  const flow = (t: EngineTask): FlowTask => {
    const state = taskState(b, t);
    const at = working.indexOf(t.n);
    return {
      n: t.n,
      text: t.text,
      ...FLOW[state],
      ...(FLOW[state].state === 'working' && { agent: `Helper ${at + 1}` }),
      ...(state === 'aside' && { why: 'Set aside' }),
      ...(state === 'blocked' && { why: t.needs?.text ?? '', needs: waitsForYou(b) }),
      ...(state === 'done' && { commits: t.commits.map((hash) => ({ hash, subject: '' })) }),
    };
  };
  const tasks = b.build.tasks.map(flow);
  const merged = (ts: FlowTask[]) => ts.filter((t) => t.state === 'merged').length;
  return {
    lanes: featuresOf(b)
      .filter((p) => !p.found?.plan)
      .map((p) => {
        const own = tasks.filter((t) => p.tasks.includes(t.n));
        return { title: p.name, merged: merged(own), tasks: own };
      }),
    merged: merged(tasks),
    total: tasks.length,
    agents: everyTask(b.build).filter((t) => t.agent === 'on').length,
    // The check runs for a whole feature.
    testing: [],
    next: tasks.filter((t) => t.state === 'built').map((t) => t.text),
  };
}

export const summaryOf = (b: EngineBuild): BuildSummary => ({
  id: b.id,
  title: b.title,
  state: b.build.status,
  needsYou: waitsForYou(b),
  done: doneOf(b),
  total: b.build.tasks.length,
  startedAt: b.startedAt,
  ...(b.endedAt && { endedAt: b.endedAt }),
});

// What needs you after the end, for its line in the chat.
function ending(b: EngineBuild) {
  if (b.build.status !== 'done') return '';
  const { check, left } = resultOf(b);
  const titles = left.map((l) => l.title);
  const { capped } = b.build;
  return `${capped ? `. ${cappedAt(capped)}` : ''}${check.result === 'failed' ? '. The check failed' : ''}${titles.length ? `. Left for you: ${titles.join('; ')}` : ''}`;
}

// The lines a build leaves in its chat, made from its state so they are there again when the chat is loaded: each
// feature that is done, each task that waits for you, and the end.
export function linesOf(b: EngineBuild): Extract<ChatEvent, { kind: 'system' }>[] {
  const { tasks, history, status, ask } = b.build;
  const last = (n: number, did: string) => history.filter((h) => h.task === n && h.did === did).at(-1)?.at;
  const line = (key: string, at: number, text: string) => ({
    id: `${b.id}:${key}:${at}`,
    kind: 'system' as const,
    text,
    at,
  });
  const parts = b.build.features.flatMap((p) => {
    if (!p.name || p.id === LATER || !p.doneAt) return [];
    const works = tasks.flatMap((t) => (p.tasks.includes(t.n) && !t.fix && t.works) || []).at(-1);
    return [line(`part-${p.id}`, p.doneAt, `${b.title}: ${p.name} is done${works ? `. ${works}` : ''}`)];
  });
  const asks = everyTask(b.build).flatMap((t) => {
    const at = t.step === 'blocked' && waitsForYou(b) && last(t.n, `${titleOf(t)} needs you`);
    return at ? [line(`task-${t.n}`, at, `${b.title}: ${nameOf(t)} needs you. ${t.needs?.text ?? ''}`)] : [];
  });
  const check = ask ? [line('check', last(ask.task, ASKS) ?? b.startedAt, `${b.title}: ${ask.needs.text}`)] : [];
  const end = isOver(b)
    ? [
        line(
          'end',
          b.endedAt ?? b.startedAt,
          `${b.title}: the build ${status === 'done' ? 'ended' : 'was stopped'}, ${tally(b)} tasks done${ending(b)}`,
        ),
      ]
    : [];
  return [...parts, ...asks, ...check, ...end];
}

const names = (ns: number[]) => `${ns.length === 1 ? 'Task' : 'Tasks'} ${ns.join(', ')}`;

function nowLine(b: EngineBuild, running: number[], next: number[]) {
  const { state, why } = stateOf(b);
  if (state === 'done' && b.build.capped) return why;
  if (state === 'done') return why === STOPPED_BY_YOU ? `Stopped, ${tally(b)} done` : `Finished, ${tally(b)} done`;
  const step = stepNow(b);
  if (b.build.status === 'paused') return why;
  const tasks = running.length ? `${names(running)} ${running.length === 1 ? 'runs' : 'run'}` : '';
  const does = tasks || (!why && step ? `${titleOf(step)} runs` : why || 'Nothing runs yet');
  return next.length ? `${does}. Next: ${names(next).toLowerCase()}` : does;
}

const triesOf = (t: EngineTask): BuildTry[] =>
  t.tries.map(({ n, start, end, result }) => ({ n, start, ...(end && { end }), ...(result && { result }) }));

const stepState = ({ step }: EngineTask): BuildStep['state'] =>
  step === 'done' || step === 'blocked' ? step : 'running';

function screenView(b: EngineBuild, s: EngineScreen): BuildScreen {
  const { id, name, app, change, why, version, states, tasks, shot, compared, accepted, back } = s;
  const part = featureOfScreen(b.build, s)?.id;
  const before = version || !b.design ? [] : beforePictures(b.home, b.design, id);
  return {
    id,
    name,
    app,
    change,
    why,
    ...(part && { part }),
    tasks,
    ...(version && { drawing: { version, file: versionFile(id, version), states } }),
    ...(before.length && { before }),
    ...(shot && { real: { at: shot.at, pictures: shot.pictures } }),
    ...(compared && { compared }),
    ...(accepted && { accepted }),
    ...(back && {
      back: { text: back.note, differences: back.differences ?? [], ...(back.task && { task: back.task }) },
    }),
  };
}

function taskView(b: EngineBuild, t: EngineTask, request: PendingRequest | undefined, limits: Limits): BuildTask {
  const notBuilt = taskNotBuilt(b.build, t, limits);
  const home = t.back && homeOf(b.build, t);
  return {
    n: t.n,
    text: t.text,
    state: taskState(b, t),
    ...(t.held && t.step === 'open' && { why: t.held }),
    ...(notBuilt && { notBuilt }),
    ...(t.fix && { fix: { ...(home && { task: home }) } }),
    ...(t.after && { after: t.after }),
    files: t.files,
    ...(t.step === 'blocked' && t.needs && { needs: t.needs }),
    ...(t.summary && { summary: t.summary }),
    ...(t.works && { works: t.works }),
    commits: t.commits,
    tries: triesOf(t),
    ...(request && { request: request.id }),
  };
}

// The tasks that start next.
function nextOf(b: EngineBuild, now: number) {
  if (isOver(b)) return [];
  const { until, atOnce } = b.build;
  return (until && until <= now ? mayAfterStop(b.build) : comingUp(b.build)).slice(0, atOnce);
}

// requests: the request each task's agent waits with. It is not in the run record, since the chat's `pending` has it.
export function viewOf(
  b: EngineBuild,
  builds: EngineBuild[],
  requests: Record<number, PendingRequest>,
  limits: Limits = { now: Date.now() },
): BuildView {
  const { build } = b;
  const why = whyNight(b, limits);
  const running = runs(b).map((t) => t.n);
  const next = nextOf(b, limits.now);
  const base = baseOf(b);
  const questions = questionsOf(b.build, requests);
  const summary = (x: EngineBuild) => {
    const s = summaryOf(x);
    return x.id === b.id && questions.some((q) => q.kind === 'request') ? { ...s, needsYou: true } : s;
  };
  return {
    ...summary(b),
    builds: builds.map(summary),
    spec: specOf(b),
    ...(b.plan && { plan: b.plan }),
    ...(base && { base }),
    now: nowLine(b, running, next),
    ...(why && { why }),
    ...(limits.full && { full: limits.full }),
    parts: featuresOf(b).map((f) => {
      const { id, name, text, tasks, found } = f;
      const notBuilt = featureNotBuilt(build, f, limits);
      const done = build.tasks.filter((t) => tasks.includes(t.n) && t.step === 'done');
      const screens = (build.screens ?? []).filter((s) => featureOfScreen(build, s)?.id === id).map((s) => s.id);
      return {
        id,
        name,
        ...(text && { text }),
        state: featureState(build, build.features.find((x) => x.id === id) ?? f),
        done: done.length,
        tasks,
        screens,
        works: isRemoved(f) ? [] : done.flatMap((t) => t.works ?? []),
        ...(found && { found: { why: found.why, ...(found.plan && { plan: found.plan }) } }),
        ...(notBuilt && { notBuilt }),
      };
    }),
    tasks: build.tasks.map((t) => taskView(b, t, requests[t.n], limits)),
    running,
    next,
    screens: (build.screens ?? []).map((s) => screenView(b, s)),
    steps: (build.steps ?? []).map((t) => ({
      n: t.n,
      kind: t.kind as BuildStep['kind'],
      ...(t.feature && { feature: t.feature }),
      name: titleOf(t),
      state: stepState(t),
      ...(t.out?.problem && { problem: t.out.problem }),
      ...(t.out?.result && { result: t.out.result }),
      ...(t.step === 'blocked' && t.needs && { needs: t.needs }),
      tries: triesOf(t),
      ...(requests[t.n] && { request: requests[t.n].id }),
    })),
    problems: problemsOf(b.build),
    ...(isOver(b) && { result: resultOf(b) }),
    ...(build.ask && { ask: { ...(build.ask.line && { line: build.ask.line }), needs: build.ask.needs } }),
    ...(build.check.command && { check: build.check.command }),
    ...(build.until && { until: build.until }),
    ...(build.more && { more: build.more }),
    ...(build.night && { night: nightOf(b) }),
    ...(build.auto && { auto: true }),
    helpers: build.atOnce,
    questions,
  };
}
