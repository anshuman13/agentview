import path from 'node:path';
import { BLOCKED, PAUSED_BY_YOU, WAITING_RESET } from '../../../../../shared/build/build.js';
import type { BuildFlow, FlowTask } from '../../../../../shared/build/flow.js';
import type { BuildSummary, BuildTask, BuildView, ChatEvent, ChatRun, Round } from '../../../../../shared/protocol.js';
import { inside } from '../../../../../shared/util.js';
import { firstSentence, STOPPED_BY_YOU } from '../runs.js';
import type { BuildPart, EngineBuild } from './runner.js';
import { ASKS, type EngineTask } from './types.js';

// What clients see of a build on the engine: the run record and task list today's apps read, and the build's own page.

// From the chat's folder, also when the build has it from the project of its worktree.
const specOf = (b: EngineBuild) =>
  path.isAbsolute(b.spec) && inside(b.spec, b.home) ? path.relative(b.home, b.spec) : b.spec;

export const isOver = (b: EngineBuild) => b.build.status === 'done' || b.build.status === 'stopped';
const doneOf = (b: EngineBuild) => b.build.tasks.filter((t) => t.step === 'done').length;
const tally = (b: EngineBuild) => `${doneOf(b)} of ${b.build.tasks.length}`;
const runs = (b: EngineBuild) => b.build.tasks.filter((t) => t.step === 'build' || t.step === 'ready');
// Without approval a blocked task waits for nobody, but the check command always does.
const waitsForYou = (b: EngineBuild) =>
  !isOver(b) && (Boolean(b.build.ask) || (!b.build.auto && b.build.tasks.some((t) => t.step === 'blocked')));

export const WAITS = 'Waits for the build before it';

function stateOf(b: EngineBuild): Pick<ChatRun, 'state' | 'why' | 'nextAt'> {
  const { status, hold, tasks } = b.build;
  if (status === 'stopped') return { state: 'done', why: STOPPED_BY_YOU, nextAt: null };
  if (status === 'done') return { state: 'done', why: `${tally(b)} done`, nextAt: null };
  if (status === 'waiting') return { state: 'paused', why: WAITS, nextAt: null };
  if (status === 'paused') return { state: 'paused', why: PAUSED_BY_YOU, nextAt: null };
  if (waitsForYou(b) && (!runs(b).length || b.build.ask)) return { state: 'paused', why: BLOCKED, nextAt: null };
  if (hold && !tasks.some((t) => t.agent === 'on')) return { state: 'paused', why: WAITING_RESET, nextAt: hold };
  return { state: 'running', why: status === 'pausing' ? 'Pausing after this task' : '', nextAt: null };
}

// The history as the rounds of a run: what each task said when it was done, and what a blocked one asks.
function rounds(b: EngineBuild): Round[] {
  const { tasks, history, ask } = b.build;
  const at = (n: number) => history.filter((h) => h.task === n).at(-1)?.at ?? b.startedAt;
  const all = tasks.flatMap((t): Omit<Round, 'n'>[] => {
    if (t.step === 'done' && t.summary)
      return [{ at: at(t.n), outcome: 'done', line: firstSentence(t.summary), task: t.text }];
    if (t.step === 'blocked')
      return [{ at: at(t.n), outcome: 'question', line: `Task ${t.n}: ${t.needs?.text ?? ''}`, task: t.text }];
    return [];
  });
  const asked = ask ? [{ at: at(ask.task), outcome: 'question' as const, line: ask.needs.text }] : [];
  return [...all.sort((x, y) => x.at - y.at), ...asked].map((r, i) => ({ n: i + 1, ...r }));
}

export function runOf(b: EngineBuild) {
  const { build } = b;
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
    endedAt: b.endedAt ?? null,
    phase: 'task' as const,
    round: 0,
    max: 0,
    progress: tally(b),
    task: (runs(b)[0] ?? build.tasks.find((t) => t.step !== 'done'))?.text,
    specAt: build.history.at(-1)?.at,
    until: build.until ?? null,
    auto: Boolean(build.auto),
    pausing: build.status === 'pausing',
    setHelpers: b.helpers,
    asked: waitsForYou(b),
    rounds: rounds(b),
    ...stateOf(b),
  };
}

const taskState = (b: EngineBuild, t: EngineTask): BuildTask['state'] => {
  if (t.step === 'open') return 'waiting';
  if (t.step === 'build') return 'building';
  if (t.step !== 'ready') return t.step;
  if (b.build.lane?.task !== t.n) return 'ready';
  return b.build.lane.step === 'merge' ? 'merging' : 'checking';
};

const FLOW: Record<BuildTask['state'], Pick<FlowTask, 'state' | 'step'>> = {
  waiting: { state: 'waiting' },
  building: { state: 'working', step: 'build' },
  ready: { state: 'built' },
  merging: { state: 'working', step: 'merge' },
  checking: { state: 'working', step: 'test' },
  blocked: { state: 'blocked' },
  done: { state: 'merged' },
};

// The parts of its plan, with what was added later in one of its own.
function partsOf(b: EngineBuild): BuildPart[] {
  const parts = b.parts ?? [];
  const known = new Set(parts.flatMap((p) => p.tasks));
  const rest = b.build.tasks.filter((t) => !known.has(t.n)).map((t) => t.n);
  return rest.length ? [...parts, { id: 'more', name: parts.length ? 'Added later' : '', tasks: rest }] : parts;
}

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
      ...(state === 'blocked' && { why: t.needs?.text ?? '', needs: waitsForYou(b) }),
      ...(state === 'done' && { commits: t.commits.map((hash) => ({ hash, subject: '' })) }),
    };
  };
  const tasks = b.build.tasks.map(flow);
  const merged = (ts: FlowTask[]) => ts.filter((t) => t.state === 'merged').length;
  return {
    lanes: partsOf(b).map((p) => {
      const own = tasks.filter((t) => p.tasks.includes(t.n));
      return { title: p.name, merged: merged(own), tasks: own };
    }),
    merged: merged(tasks),
    total: tasks.length,
    agents: b.build.tasks.filter((t) => t.agent === 'on').length,
    testing: tasks.filter((t) => t.step === 'test').map((t) => t.text),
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

// The lines a build leaves in its chat, made from its state so they are there again when the chat is loaded: each part that
// is done, each task that waits for you, and the end.
export function linesOf(b: EngineBuild): Extract<ChatEvent, { kind: 'system' }>[] {
  const { tasks, history, status, ask } = b.build;
  const last = (n: number, did: string) => history.filter((h) => h.task === n && h.did === did).at(-1)?.at;
  const line = (key: string, at: number, text: string) => ({
    id: `${b.id}:${key}:${at}`,
    kind: 'system' as const,
    text,
    at,
  });
  const parts = (b.parts ?? []).flatMap((p) => {
    const own = tasks.filter((t) => p.tasks.includes(t.n));
    if (!own.length || own.some((t) => t.step !== 'done')) return [];
    const at = Math.max(...own.map((t) => last(t.n, `Task ${t.n} is done`) ?? b.startedAt));
    const works = own.flatMap((t) => t.works ?? []).at(-1);
    return [line(`part-${p.id}`, at, `${b.title}: ${p.name} is done${works ? `. ${works}` : ''}`)];
  });
  const asks = tasks.flatMap((t) => {
    const at = t.step === 'blocked' && waitsForYou(b) && last(t.n, `Task ${t.n} needs you`);
    return at ? [line(`task-${t.n}`, at, `${b.title}: task ${t.n} needs you. ${t.needs?.text ?? ''}`)] : [];
  });
  const check = ask ? [line('check', last(ask.task, ASKS) ?? b.startedAt, `${b.title}: ${ask.needs.text}`)] : [];
  const end = isOver(b)
    ? [
        line(
          'end',
          b.endedAt ?? b.startedAt,
          `${b.title}: the build ${status === 'done' ? 'ended' : 'was stopped'}, ${tally(b)} tasks done`,
        ),
      ]
    : [];
  return [...parts, ...asks, ...check, ...end];
}

const names = (ns: number[]) => `${ns.length === 1 ? 'Task' : 'Tasks'} ${ns.join(', ')}`;

function nowLine(b: EngineBuild, running: number[], next: number[]) {
  const { state, why } = stateOf(b);
  if (state === 'done') return why === STOPPED_BY_YOU ? `Stopped, ${tally(b)} done` : `Finished, ${tally(b)} done`;
  const does = running.length
    ? `${names(running)} ${running.length === 1 ? 'runs' : 'run'}`
    : why || 'Nothing runs yet';
  return next.length ? `${does}. Next: ${names(next).toLowerCase()}` : does;
}

// requests: the permission request each task's agent waits on.
export function viewOf(b: EngineBuild, builds: EngineBuild[], requests: Record<number, string>): BuildView {
  const { build } = b;
  const running = runs(b).map((t) => t.n);
  const open = isOver(b) ? [] : build.tasks.filter((t) => t.step === 'open').map((t) => t.n);
  const next = open.slice(0, build.atOnce);
  return {
    ...summaryOf(b),
    builds: builds.map(summaryOf),
    spec: specOf(b),
    ...(b.plan && { plan: b.plan }),
    now: nowLine(b, running, next),
    parts: partsOf(b).map((p) => {
      const own = build.tasks.filter((t) => p.tasks.includes(t.n));
      const done = own.filter((t) => t.step === 'done');
      return { ...p, done: done.length, works: done.flatMap((t) => t.works ?? []) };
    }),
    tasks: build.tasks.map((t) => ({
      n: t.n,
      text: t.text,
      state: taskState(b, t),
      ...(t.held && t.step === 'open' && { why: t.held }),
      ...(t.after && { after: t.after }),
      files: t.files,
      ...(t.step === 'blocked' && t.needs && { needs: t.needs }),
      ...(t.summary && { summary: t.summary }),
      ...(t.works && { works: t.works }),
      commits: t.commits,
      tries: t.tries.map(({ n, start, end, result }) => ({ n, start, ...(end && { end }), ...(result && { result }) })),
      ...(requests[t.n] && { request: requests[t.n] }),
    })),
    running,
    next,
    ...(build.ask && { ask: { ...(build.ask.line && { line: build.ask.line }), needs: build.ask.needs } }),
    ...(build.check.command && { check: build.check.command }),
    ...(build.until && { until: build.until }),
    ...(build.auto && { auto: true }),
    helpers: build.atOnce,
  };
}
