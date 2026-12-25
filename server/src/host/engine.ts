import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { plural } from '../../../shared/util.js';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import { BUILD_CAP_PCT, BUILD_HELPERS, burnRate, buildHelpers } from '../../../shared/build/build.js';
import { finalCheck, specDesign } from '../../../shared/build/specTasks.js';
import { taskList } from '../../../shared/build/taskPart.js';
import { provider, rememberProvider } from '../agent/registry.js';
import { noteTaskSession } from '../agent/taskSessions.js';
import type { TaskLink } from '../agent/types.js';
import { STATE_DIR } from '../config.js';
import { log } from '../log.js';
import { specFile } from '../session/build/engine/brief.js';
import { everyTask, nameOf } from '../session/build/engine/draft.js';
import { newBuild } from '../session/build/engine/engine.js';
import { branchOf } from '../session/build/engine/lane/merge.js';
import { BuildRunner, type EngineBuild, type RunnerDeps } from '../session/build/engine/runner.js';
import { SessionLost } from '../session/build/engine/taskAgent.js';
import { isOver } from '../session/build/engine/view.js';
import { withFeatures, type SavedBuild } from '../session/build/engine/features.js';
import { designScreens } from '../session/build/engine/screens.js';
import type { EngineFeature } from '../session/build/engine/types.js';
import { headOf } from '../session/build/commits.js';
import { AgentSession } from '../session/session.js';
import { latestSample, samplesSince, type UsageKey } from '../usage/store.js';
import { applyInitialModel } from './start/initialModel.js';
import { runs } from './listing.js';
import { askYou, chatNow, firstSessionOf, shareRequest, showBuild, tellChat } from './buildChats.js';
import { broadcast, tasks } from './state.js';

// The builds that run on the engine. Each is one file, written on every change.
const DIR = path.join(STATE_DIR, 'builds');
const fileOf = (id: string) => path.join(DIR, `${id}.json`);
const runners = new Map<string, BuildRunner>();
let known: Map<string, EngineBuild> | undefined;

// Every build by its id, the ended ones too.
function builds() {
  if (known) return known;
  known = new Map();
  mkdirSync(DIR, { recursive: true });
  for (const name of readdirSync(DIR).filter((n) => n.endsWith('.json'))) {
    const b = readJsonSync<SavedBuild | null>(path.join(DIR, name), null);
    if (b?.build) known.set(b.id, withFeatures(b));
    else log('build', `could not read ${name}`);
  }
  return known;
}

export const allBuilds = () => [...builds().values()].sort((a, b) => a.startedAt - b.startedAt);
export const buildOf = (id: string) => builds().get(id);

// The task each running session works on, by the session's id here.
const working = new Map<string, { build: string; task: number }>();
export const taskOf = (sessionId: string) => working.get(sessionId);
export const sessionsOf = (build: string) =>
  [...tasks.values()].flatMap((s) => {
    const at = working.get(s.id);
    return at?.build === build ? [{ s, task: at.task }] : [];
  });

// The first request each task's agent waits with, by the task, without those you put off.
export const requestsOf = (build: string) =>
  Object.fromEntries(
    sessionsOf(build).flatMap(({ s, task }) =>
      s.state.pending
        .filter((r) => !r.until)
        .slice(0, 1)
        .map((r) => [task, r]),
    ),
  );

export function nameIn(b: EngineBuild, task: number) {
  const t = everyTask(b.build).find((x) => x.n === task);
  return t ? nameOf(t) : `task ${task}`;
}

// The session of one try, in the build's folder or the task's worktree. It is no chat of its own.
async function openTask(b: EngineBuild, task: number, cwd: string, link: TaskLink, resume?: string) {
  const p = provider(b.provider, b.runtime);
  // A session that was never written, or whose file is gone, has nothing to go on from. Codex does not always tell where
  // its file is, and then says itself that the thread is gone.
  const saved = resume && p.transcripts.path(resume);
  if (resume && (saved ? !existsSync(saved) : b.provider !== 'codex'))
    throw new SessionLost('Its saved session is gone');
  await p.verifyLimits(cwd, resume, b.account);
  const s = new AgentSession(cwd, p.driver(cwd, resume, false, false, b.account), resume ?? null, link);
  s.title = `${path.basename(b.spec, '.md')}: ${nameIn(b, task)}`;
  s.state.session.runtime = b.runtime;
  if (b.effort) s.state.session.effort = b.effort;
  if (resume) await s.loadHistory();
  s.approvals.deadline = () => buildOf(b.id)?.build.until;
  let known = resume;
  s.onMessage((m) => {
    broadcast(m, s);
    shareRequest(b.id, task, s, m);
    const { sessionId, account } = s.state.session;
    if (m.type !== 'session' || !sessionId || sessionId === known) return;
    known = sessionId;
    void noteTaskSession(sessionId, b.id).catch((err) => log('build', 'could not note a task session', err));
    p.rememberAccount?.(sessionId, account);
    rememberProvider(sessionId, b.provider, b.runtime);
  });
  tasks.set(s.id, s);
  working.set(s.id, { build: b.id, task });
  // The CLI takes its tools at launch, and setting the model launches it.
  s.driver.setLean?.(true);
  if (b.runtime !== 'openrouter-native') applyInitialModel(s, b.model);
  else if (b.model && !resume) await s.setModel(b.model);
  return s;
}

// Your number of helpers, or the projection without one, and one task when the usage limit is close.
function room(b: EngineBuild) {
  try {
    const key = b.account ?? provider(b.provider, b.runtime).usage.chatKey();
    const latest = key ? latestSample(key) : null;
    if (!key || !latest?.fiveHour) return 1;
    const rate = burnRate(samplesSince(key, Date.now() - 15 * 60_000));
    const agents = Math.max(1, everyTask(b.build).filter((t) => t.agent === 'on').length);
    const usage = {
      ...latest.fiveHour,
      perAgent: rate === null ? null : rate / agents,
      weekPct: latest.week?.pct ?? null,
      helpers: b.helpers,
    };
    return Math.max(1, buildHelpers(usage));
  } catch (err) {
    log('build', 'usage', err);
    return 1;
  }
}

// A sample from before the reset says nothing about this week.
function weekOf(key?: UsageKey) {
  const week = key && latestSample(key)?.week;
  return !week || (week.resetsAt && week.resetsAt <= Date.now()) ? undefined : week;
}

// The weekly usage in percent, 0 when it is not known.
export const weekUsed = (key?: UsageKey) => weekOf(key)?.pct ?? 0;

// The weekly limit stops builds now, until `from` when that is known.
export function weekFull(key?: UsageKey) {
  const week = weekOf(key);
  if (!week || week.pct < BUILD_CAP_PCT) return undefined;
  return week.resetsAt ? { from: week.resetsAt } : {};
}

function week(b: EngineBuild) {
  try {
    return weekUsed(b.account ?? provider(b.provider, b.runtime).usage.chatKey());
  } catch (err) {
    log('build', 'weekly usage', err);
    return undefined;
  }
}

function write(b: EngineBuild) {
  writeJsonSync(fileOf(b.id), b);
  builds().set(b.id, b);
  showBuild(b);
}

const deps: RunnerDeps = {
  write,
  open: openTask,
  closed: (s) => {
    tasks.delete(s.id);
    working.delete(s.id);
  },
  chatOf: (b) => firstSessionOf(b.id),
  room,
  week,
  changed(b, before) {
    tellChat(b, before);
    if (isOver(b)) beginNext(b.id);
  },
  needsYou: askYou,
};

// Also for a build that has ended, which goes on when you give it work.
export function runnerOf(id: string) {
  const b = buildOf(id);
  if (!b) return undefined;
  const runner = runners.get(id) ?? new BuildRunner(b, deps);
  runners.set(id, runner);
  return runner;
}

// The builds of one chat, which it runs one at a time.
const besides = (id: string) => allBuilds().filter((b) => b.id !== id && chatNow(b.id) === chatNow(id));
const goesOn = (b: EngineBuild) => !isOver(b) && b.build.status !== 'waiting';
export const anotherRuns = (id: string) => besides(id).find(goesOn);

// The folders open builds work in, whose worktrees stay while they do.
export const engineFolders = () => allBuilds().flatMap((b) => (isOver(b) ? [] : [b.cwd]));

function beginNext(over: string) {
  if (anotherRuns(over)) return;
  const next = besides(over).find((b) => b.build.status === 'waiting');
  if (next) runnerOf(next.id)?.send({ kind: 'begin' });
}

export type NewEngineBuild = Pick<
  EngineBuild,
  | 'cwd'
  | 'spec'
  | 'provider'
  | 'runtime'
  | 'account'
  | 'model'
  | 'effort'
  | 'helpers'
  | 'home'
  | 'chat'
  | 'title'
  | 'plan'
  | 'settled'
>;
// chatId: the open chat it belongs to. check: the command you approved, the only one it runs without asking.
type StartOptions = {
  chatId: string;
  check?: string;
  // The spec names a check command, and you said before the start that none may run.
  refusedCheck?: boolean;
  until?: number;
  // What to look for when all is built before the stop time.
  more?: string;
  auto?: boolean;
  features?: EngineFeature[];
};

// helpers: how many tasks run at once.
export async function startEngineBuild(
  o: NewEngineBuild,
  { chatId, check, refusedCheck, until, more, auto, features }: StartOptions,
) {
  const text = await readFile(specFile(o), 'utf8');
  const list = taskList(text);
  const open = list.filter((t) => t.open);
  if (!open.length) throw new Error(`${o.spec} has no open task`);
  const early = open.find((t) => t.after.some((n) => n >= t.n));
  if (early) throw new Error(`Task ${early.n} of ${o.spec} has to come after the tasks named on its "After:" line`);
  const id = randomUUID();
  const design = o.plan ?? specDesign(text) ?? undefined;
  const screens = designScreens(o.home, design, list);
  // Worktrees need a commit to start from.
  const git = await headOf(o.cwd);
  const build = {
    ...newBuild(
      list.map((t) => ({ ...t, over: !t.open })),
      git ? Math.max(1, o.helpers ?? BUILD_HELPERS) : 1,
      check,
      features,
    ),
    ...(refusedCheck && { check: { line: finalCheck(text).command } }),
    status: 'waiting' as const,
    ...(until && { until }),
    ...(until && more && { more }),
    ...(auto && { auto: true as const }),
    // Only Claude has the tools of the last steps.
    ...(!finalCheck(text).skip && o.provider === 'claude' && { final: true as const }),
    ...(screens?.length && { screens }),
  };
  const b = {
    ...o,
    ...(screens && { design }),
    id,
    ...(git && { branch: await branchOf(o.cwd) }),
    bases: {},
    startedAt: Date.now(),
    build,
  };
  showBuild(b, { chatId, sessionId: o.chat });
  write(b);
  log('build', `started build ${id} with ${plural(open.length, 'task')}`);
  if (!anotherRuns(id)) runnerOf(id)?.send({ kind: 'begin' });
  return id;
}

// An ended build can still have a worktree to remove.
const settled = (b: EngineBuild) => isOver(b) && !Object.keys(b.trees ?? {}).length;

// After a start of the host: each open build goes on from its saved state.
export function resumeEngineBuilds() {
  for (const b of allBuilds()) {
    if (!isOver(b) || runs.get(b.id)) showBuild(b);
    if (b.build.status !== 'waiting' && !settled(b) && !runners.has(b.id)) runnerOf(b.id)?.send({ kind: 'restart' });
  }
  // One that ended just before the restart has not started the next.
  for (const b of allBuilds()) if (b.build.status === 'waiting') beginNext(b.id);
}

// Its chat is deleted.
export function forgetBuild(id: string) {
  runners.get(id)?.close();
  runners.delete(id);
  rmSync(fileOf(id), { force: true });
  builds().delete(id);
}

export function holdEngine(on: boolean) {
  for (const r of runners.values()) if (!isOver(r.build)) r.send({ kind: 'restarting', on });
}
