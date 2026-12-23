import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { plural } from '../../../shared/util.js';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import { BUILD_HELPERS, burnRate, buildHelpers } from '../../../shared/build/build.js';
import { finalCheck } from '../../../shared/build/specTasks.js';
import { taskList } from '../../../shared/build/taskPart.js';
import { provider, rememberProvider } from '../agent/registry.js';
import { noteTaskSession } from '../agent/taskSessions.js';
import type { TaskLink } from '../agent/types.js';
import { STATE_DIR } from '../config.js';
import { log } from '../log.js';
import { specFile } from '../session/build/engine/brief.js';
import { newBuild } from '../session/build/engine/engine.js';
import { branchOf } from '../session/build/engine/merge.js';
import { BuildRunner, type EngineBuild, type RunnerDeps } from '../session/build/engine/runner.js';
import { SessionLost } from '../session/build/engine/taskAgent.js';
import { headOf } from '../session/build/proof.js';
import { AgentSession } from '../session/session.js';
import { loadSettings } from '../settings.js';
import { latestSample, samplesSince } from '../usage/store.js';
import { applyInitialModel } from './initialModel.js';
import { broadcast, tasks } from './state.js';

// The builds that run on the engine. Each is one file, written on every change.
const DIR = path.join(STATE_DIR, 'builds');
const fileOf = (id: string) => path.join(DIR, `${id}.json`);
const runners = new Map<string, BuildRunner>();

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
  s.title = `${path.basename(b.spec, '.md')}: task ${task}`;
  s.state.session.runtime = b.runtime;
  if (b.effort) s.state.session.effort = b.effort;
  if (resume) await s.loadHistory();
  let known = resume;
  s.onMessage((m) => {
    broadcast(m, s);
    const { sessionId, account } = s.state.session;
    if (m.type !== 'session' || !sessionId || sessionId === known) return;
    known = sessionId;
    void noteTaskSession(sessionId, b.id).catch((err) => log('build', 'could not note a task session', err));
    p.rememberAccount?.(sessionId, account);
    rememberProvider(sessionId, b.provider, b.runtime);
  });
  tasks.set(s.id, s);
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
    const agents = Math.max(1, b.build.tasks.filter((t) => t.agent === 'on').length);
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

const deps: RunnerDeps = {
  write: (b) => writeJsonSync(fileOf(b.id), b),
  open: openTask,
  closed: (s) => void tasks.delete(s.id),
  room,
};

export type NewEngineBuild = Pick<
  EngineBuild,
  'cwd' | 'spec' | 'provider' | 'runtime' | 'account' | 'model' | 'effort' | 'helpers'
>;

// helpers: how many tasks run at once.
export async function startEngineBuild(o: NewEngineBuild) {
  if (!loadSettings().buildEngine) throw new Error('The build engine is off');
  const spec = await readFile(specFile(o), 'utf8');
  const list = taskList(spec);
  const open = list.filter((t) => t.open).length;
  if (!open) throw new Error(`${o.spec} has no open task`);
  const id = randomUUID();
  // Worktrees need a commit to start from.
  const git = await headOf(o.cwd);
  const build = newBuild(
    list.map((t) => ({ text: t.text, files: t.files, over: !t.open })),
    git ? (o.helpers ?? BUILD_HELPERS) : 1,
    finalCheck(spec).command,
  );
  const runner = new BuildRunner({ ...o, id, ...(git && { branch: await branchOf(o.cwd) }), bases: {}, build }, deps);
  runners.set(id, runner);
  log('build', `started build ${id} with ${plural(open, 'task')}`);
  runner.send({ kind: 'begin' });
  return runner;
}

// An ended build can still have a worktree to remove, or a merge to take out that a stop did not get to.
const isOver = (b: EngineBuild) =>
  ['done', 'stopped'].includes(b.build.status) &&
  !Object.keys(b.trees ?? {}).length &&
  (!b.merged || Boolean(b.merged.passed));

// After a start of the host: each open build goes on from its saved state.
export function resumeEngineBuilds() {
  if (!loadSettings().buildEngine) return;
  mkdirSync(DIR, { recursive: true });
  for (const name of readdirSync(DIR).filter((n) => n.endsWith('.json'))) {
    const b = readJsonSync<EngineBuild | null>(path.join(DIR, name), null);
    if (!b?.build) log('build', `could not read ${name}`);
    if (!b?.build || isOver(b) || runners.has(b.id)) continue;
    const runner = new BuildRunner(b, deps);
    runners.set(b.id, runner);
    runner.send({ kind: 'restart' });
  }
}

export function holdEngine(on: boolean) {
  for (const r of runners.values())
    if (!['done', 'stopped'].includes(r.state.status)) r.send({ kind: 'restarting', on });
}
