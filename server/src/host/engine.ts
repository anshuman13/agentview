import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { plural } from '../../../shared/util.js';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import { taskList } from '../../../shared/build/taskPart.js';
import { provider, rememberProvider } from '../agent/registry.js';
import { noteTaskSession } from '../agent/taskSessions.js';
import type { TaskLink } from '../agent/types.js';
import { STATE_DIR } from '../config.js';
import { log } from '../log.js';
import { specFile } from '../session/build/engine/brief.js';
import { newBuild } from '../session/build/engine/engine.js';
import { BuildRunner, type EngineBuild, type RunnerDeps } from '../session/build/engine/runner.js';
import { SessionLost } from '../session/build/engine/taskAgent.js';
import { AgentSession } from '../session/session.js';
import { loadSettings } from '../settings.js';
import { applyInitialModel } from './initialModel.js';
import { broadcast, tasks } from './state.js';

// The builds that run on the engine. Each is one file, written on every change.
const DIR = path.join(STATE_DIR, 'builds');
const fileOf = (id: string) => path.join(DIR, `${id}.json`);
const runners = new Map<string, BuildRunner>();

// The session of one try. It works in the build's folder and is no chat of its own.
async function openTask(b: EngineBuild, task: number, link: TaskLink, resume?: string) {
  const p = provider(b.provider, b.runtime);
  // A session that was never written, or whose file is gone, has nothing to go on from. Codex does not always tell where
  // its file is, and then says itself that the thread is gone.
  const saved = resume && p.transcripts.path(resume);
  if (resume && (saved ? !existsSync(saved) : b.provider !== 'codex'))
    throw new SessionLost('Its saved session is gone');
  await p.verifyLimits(b.cwd, resume, b.account);
  const s = new AgentSession(b.cwd, p.driver(b.cwd, resume, false, false, b.account), resume ?? null, link);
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

const deps: RunnerDeps = {
  write: (b) => writeJsonSync(fileOf(b.id), b),
  open: openTask,
  closed: (s) => void tasks.delete(s.id),
  // One task at a time works on the build's branch itself, so its commits are there already.
  merge: async () => ({ ok: true, detail: "It worked on the build's own branch" }),
  check: async () => ({ ok: true, detail: 'No check command is run yet' }),
};

export type NewEngineBuild = Pick<
  EngineBuild,
  'cwd' | 'spec' | 'provider' | 'runtime' | 'account' | 'model' | 'effort'
>;

export async function startEngineBuild(o: NewEngineBuild) {
  if (!loadSettings().buildEngine) throw new Error('The build engine is off');
  const list = taskList(await readFile(specFile(o), 'utf8'));
  const open = list.filter((t) => t.open).length;
  if (!open) throw new Error(`${o.spec} has no open task`);
  const id = randomUUID();
  const build = newBuild(
    list.map((t) => ({ text: t.text, files: t.files, over: !t.open })),
    1,
  );
  const runner = new BuildRunner({ ...o, id, bases: {}, build }, deps);
  runners.set(id, runner);
  log('build', `started build ${id} with ${plural(open, 'task')}`);
  runner.send({ kind: 'begin' });
  return runner;
}

const isOver = (b: EngineBuild) => b.build.status === 'done' || b.build.status === 'stopped';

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
