// A whole build on the engine with a scripted Claude (engine/fakeClaude.ts), on a real server in a temp home with a temp
// repo: the plan, another choice, Build all, three tasks at once, a question, a new server in the middle, a screen that
// goes back and the result. A build of the old loop is open when the setting changes. Prints which agent got which brief,
// and fails when a task got none or more than one, or when the build did not follow the rules.
//   bun scripts/stub/engineRun.ts
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BuildAct, BuildPlan, BuildView, ChatRun, LiveChat, PlanAct } from '../../shared/protocol';
import { git } from './claude';
import { ASKS, AT_ONCE, DIFFERENCE, LOG, OLD_CUT, RUN_HOME, type Told } from './engine/fakeClaude';

const ROOT = path.resolve(import.meta.dir, '../..');
const LIMIT_MS = 110_000;
const WAIT_MS = 30_000;
const OLD_SPEC = '.mekk/specs/old.md';

const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'mekk-run-')));
const state = path.join(home, '.mekk');
const shop = path.join(home, 'workspace/shop');
const other = path.join(home, 'workspace/other');
const probe = Bun.serve({ port: 0, fetch: () => new Response() });
const port = Number(probe.port);
await probe.stop(true);

const env = {
  HOME: home,
  [RUN_HOME]: home,
  TMPDIR: os.tmpdir(),
  // Without the Homebrew folders there is no real claude, codex, gh or netbird to find.
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  BUN_OPTIONS: `--preload ${path.join(import.meta.dir, 'engine/fakeClaude.ts')}`,
  PORT: String(port),
  AGENTVIEW_PORT: String(port),
  AGENTVIEW_NO_SELF_UPDATE: '1',
  ASSISTANT_HUB: 'http://127.0.0.1:1',
  CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Stub',
  GIT_AUTHOR_EMAIL: 'stub@example.com',
  GIT_COMMITTER_NAME: 'Stub',
  GIT_COMMITTER_EMAIL: 'stub@example.com',
};

let server: Bun.Subprocess | undefined;
let failed = 0;
const say = (text: string) => console.log(text);
function check(ok: boolean, what: string) {
  say(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
}

async function until<T>(what: string, get: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (const end = Date.now() + WAIT_MS; Date.now() < end; await Bun.sleep(50)) {
    const got = await get();
    if (got) return got;
  }
  throw new Error(`Waited ${WAIT_MS / 1000} s for ${what}`);
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const hostPid = () => {
  const file = path.join(state, `host-${port}.sock.pid`);
  return existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0;
};

async function api<T = unknown>(route: string, body?: unknown): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000),
  });
  const got = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(`${route}: ${res.status} ${got?.error}`);
  return got;
}

// What an app that connects is told first.
async function hello() {
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(20_000)]);
  const res = await fetch(`http://127.0.0.1:${port}/api/events`, { signal });
  const text = new TextDecoder();
  let left = '';
  let chats: LiveChat[] = [];
  try {
    for await (const chunk of res.body as ReadableStream<Uint8Array>) {
      left += text.decode(chunk, { stream: true });
      const lines = left.split('\n');
      left = lines.pop() ?? '';
      for (const line of lines.filter((l) => l.startsWith('data: '))) {
        const m = JSON.parse(line.slice(6));
        if (m.type === 'live') chats = m.chats;
        if (m.type === 'runs') return { chats, runs: m.runs as ChatRun[] };
      }
    }
    throw new Error('The event stream ended');
  } finally {
    stop.abort();
  }
}

const settings = (more: object) =>
  writeFileSync(
    path.join(state, 'settings.json'),
    JSON.stringify({ roots: ['~/workspace'], ask: { port: 0 }, ...more }),
  );

async function start() {
  const log = openSync(path.join(state, 'logs/server.log'), 'a');
  server = Bun.spawn([process.execPath, path.join(ROOT, 'server/src/index.ts'), shop], {
    cwd: path.join(ROOT, 'server'),
    env,
    stdout: log,
    stderr: log,
  });
  closeSync(log);
  const { pid } = server;
  await until('the server', () => {
    if (server?.exitCode != null) throw new Error('The server ended at its start');
    return fetch(`http://127.0.0.1:${port}/api/connect`).catch(() => null);
  });
  const host = await until('the agent host', hostPid);
  await until('its chats', async () => (await hello().catch(() => null))?.chats.length);
  say(`Server ${pid} with agent host ${host} on port ${port}`);
  return [pid, host];
}

// As the menu bar's Quit: the server first, then its host, which saves the chats.
async function stop(pids: number[]) {
  for (const pid of pids) {
    process.kill(pid, 'SIGTERM');
    await until(`process ${pid} to end`, () => !alive(pid));
  }
  say(`Server ${pids[0]} and agent host ${pids[1]} ended`);
}

function repo(cwd: string) {
  mkdirSync(path.join(cwd, '.mekk/specs'), { recursive: true });
  writeFileSync(path.join(cwd, '.gitignore'), '.mekk\n');
  git(cwd, 'init', '-q', '-b', 'main');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', 'Start');
}

const told = () =>
  (existsSync(path.join(home, LOG)) ? readFileSync(path.join(home, LOG), 'utf8') : '')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Told);
const briefOf = (t: Told) => Number(/^Task (\d+) of \d+ of a build\./.exec(t.text)?.[1] ?? 0);

async function chatIn(cwd: string, text: string, first = text) {
  await api('/api/cmd', { type: 'new_session', cwd, text, id: crypto.randomUUID() });
  return until(`the session of the chat in ${path.basename(cwd)}`, async () => {
    const mine = (await hello()).chats.filter((c) => c.cwd === cwd && c.sessionId);
    return mine.find((c) => told().some((t) => t.session === c.sessionId && t.text === first))?.sessionId;
  });
}
const chatOf = async (session: string) =>
  (await until('the chat', async () => (await hello()).chats.find((c) => c.sessionId === session))).id;

async function openOldBuild() {
  const tasks = [1, 2, 3].map((n) => `- [ ] Old part ${n}\n  Files: \`part-${n}.txt\`\n`).join('');
  writeFileSync(path.join(other, OLD_SPEC), `# Old\nGoal: three files.\nFinal check: skip\n\n## Tasks\n${tasks}`);
  const session = await chatIn(other, 'Hello');
  await api(`/api/cmd?chat=${await chatOf(session)}`, { type: 'prompt', text: `/build ${OLD_SPEC}`, id: 'old' });
  await until(`task ${OLD_CUT} of the old build`, () =>
    told().some((t) => t.text.startsWith(`Build run, task ${OLD_CUT}`)),
  );
  return until('its run', async () => (await hello()).runs.find((r) => r.kind === 'build' && r.state === 'running'));
}

async function oldBuildEnds({ id }: ChatRun) {
  const run = () => hello().then(({ runs }) => runs.find((r) => r.id === id));
  const end = await until('the old build to end', async () => {
    const now = await run();
    return now?.state === 'done' && now;
  });
  say('\nThe build that was open');
  check(end.progress === '3 of 3' && !end.engine, `went on with the old loop: ${end.progress}, ${end.why}`);
  const engines = path.join(state, 'builds');
  check(!existsSync(engines) || !new Bun.Glob('*.json').scanSync(engines).next().value, 'has no build on the engine');
  check(!told().some((t) => t.text.startsWith('Task ')), 'got no brief of the engine');
}

async function planned(session: string) {
  const plan = async () => {
    const got = await api<BuildPlan | null>(`/api/build/plan?chat=${await chatOf(session)}`);
    return got?.slug ? got : null;
  };
  const act = async (a: PlanAct) => api(`/api/build/plan?chat=${await chatOf(session)}&slug=refunds`, a);
  const first = await until('the plan', plan);
  say('\nPlan');
  check(first.tasks === 12 && first.parts.length === 4, `${first.parts.length} parts and ${first.tasks} tasks`);
  await act({ op: 'choose', choice: 'age', option: '14 days' });
  const changed = await until('the plan with the other choice', async () => {
    const now = await plan();
    return now?.choices[0].pick === '14 days' && !now.waits && now;
  });
  check(changed.rev !== first.rev, 'the other choice is in the plan');
  check(readFileSync(path.join(shop, changed.spec), 'utf8').includes('**14 days**'), 'and in the spec');
  const stale = await act({ op: 'approve', rev: first.rev }).catch(String);
  check(String(stale).includes('has changed'), 'Build all on the plan from before it is refused');
  await act({ op: 'approve', rev: changed.rev });
}

const viewOf = async (session: string) => api<BuildView>(`/api/build/run?chat=${await chatOf(session)}`);
const act = async (session: string, a: BuildAct) => api(`/api/build/run?chat=${await chatOf(session)}`, a);
const list = (ns: number[]) => ns.join(', ');

async function toTheRestart(session: string) {
  const asked = await until('the question', async () => {
    const v = await viewOf(session);
    return v.tasks[ASKS - 1].needs && v;
  });
  say('\nBuild');
  check(asked.needsYou && asked.tasks[ASKS - 1].needs?.answers?.length === 2, `task ${ASKS} asks a question`);
  await act(session, { op: 'answer', task: ASKS, text: '14 days' });
  await until('the answer to arrive', () => told().some((t) => t.text === 'Message from the user:\n14 days'));
  let most = 0;
  const v = await until('three tasks at once', async () => {
    const now = await viewOf(session);
    most = Math.max(most, now.running.length);
    return list(now.running) === list(AT_ONCE) && now;
  });
  check(most === 3, `tasks ${list(v.running)} run at once, never more, and ${v.done} others are done`);
  return v;
}

async function toTheEnd(session: string, before: BuildView) {
  const ended = await until('the end of the build', async () => {
    const v = await viewOf(session);
    return v.state === 'done' && v;
  });
  const tries = (v: BuildView) => JSON.stringify(AT_ONCE.map((n) => v.tasks[n - 1].tries.map((t) => t.n)));
  check(ended.id === before.id && tries(ended) === tries(before), 'the same agents went on after the restart');
  check(ended.done === 12, `${ended.done} of ${ended.total} tasks done`);
  check(
    ended.screens.every((s) => s.real && s.waits),
    'every screen has its real picture and waits for a look',
  );
  const order = ended.screens.find((s) => s.id === 'order');
  check(order?.compared?.differences[0]?.text === DIFFERENCE, 'Compare shows what differs on the order page');

  await act(session, { op: 'send_back', screen: 'order', text: 'Make it smaller' });
  const again = await until('the end after the screen went back', async () => {
    const v = await viewOf(session);
    return v.state === 'done' && v.total === 13 && v;
  });
  const built = again.screens.find((s) => s.id === 'order');
  check(again.done === 13 && !built?.compared?.differences.length, 'the screen that went back is built again');
  for (const s of again.screens) await act(session, { op: 'good', screen: s.id });
  const last = await viewOf(session);
  check(
    last.screens.every((s) => s.accepted),
    'every screen is good',
  );
  return last;
}

async function result(session: string, v: BuildView, base: string) {
  say('\nResult');
  const { parts = [], check: ran, left, unchecked } = v.result ?? {};
  for (const p of parts) say(`  ${p.name}: ${p.now}`);
  check(parts.length === 4 && parts.every((p) => p.state === 'done'), 'every part is done');
  check(
    ran?.result === 'passed' && left?.length === 0 && unchecked?.length === 1,
    'the check passed and nothing is left',
  );
  check(v.base === base, 'Review changes starts where the build did');
  const chat = await until('the chat', async () => (await hello()).chats.find((c) => c.sessionId === session));
  const dir = chat.workDir ?? shop;
  const files = git(dir, 'ls-tree', '-r', '--name-only', 'HEAD')
    .split('\n')
    .filter((f) => f.startsWith('src/'));
  check(files.length === 13 && !git(dir, 'status', '--porcelain'), `${files.length} files are on the chat's branch`);
  const trees = await until('the worktrees of the tasks to go', () => {
    const now = git(shop, 'worktree', 'list').split('\n');
    return !now.some((t) => t.includes('-task-')) && now;
  });
  check(trees.length <= 2, 'no worktree of a task is left');
  const mine = told().filter((t) => t.session === session);
  check(mine.length === 2, 'the chat only got what you said: the request and the choice');
}

function briefs(total: number) {
  say('\nBriefs');
  const all = told();
  for (let n = 1; n <= total; n++) {
    const got = all.filter((t) => briefOf(t) === n);
    const later = all.filter((t) => got.some((g) => g.session === t.session && g !== t));
    const more = later.map((t) => `, then "${t.text.split('\n').join(' ').slice(0, 42)}"`).join('');
    check(got.length === 1, `task ${n}: ${got.length} brief, session ${got[0]?.session.slice(0, 8)}${more}`);
  }
  check(!all.some((t) => briefOf(t) > total), 'no brief for another task');
  const logs = ['host.log', 'server.log'].map((f) => readFileSync(path.join(state, 'logs', f), 'utf8')).join('');
  const errors = [...logs.matchAll(/^.*(?:un(?:handled|caught)|\[build\] could not).*$/gm)].map(([line]) => line);
  for (const line of errors) say(`  ${line}`);
  check(!errors.length, 'the logs hold no error of the build');
  const trouble = all.filter((t) => t.trouble);
  for (const t of trouble) say(`  ${t.trouble}`);
  check(!trouble.length, 'no agent met something it did not expect');
}

async function run() {
  for (const dir of [path.join(state, 'logs'), path.join(home, '.claude')]) mkdirSync(dir, { recursive: true });
  const login = JSON.stringify({ oauthAccount: {}, hasCompletedOnboarding: true });
  for (const file of ['.claude.json', '.claude/.claude.json']) writeFileSync(path.join(home, file), login);
  repo(shop);
  repo(other);

  settings({ buildEngine: false });
  let pids = await start();
  const old = await openOldBuild();
  say(`Task ${OLD_CUT} of a build on the old loop runs`);
  await stop(pids);

  settings({});
  pids = await start();
  await oldBuildEnds(old);
  const session = await chatIn(
    shop,
    '/build helpers 3 Refunds',
    'Plan this build with write_plan. I start it with Build all: Refunds',
  );
  await planned(session);
  const before = await toTheRestart(session);
  await stop(pids);
  await start();
  const last = await toTheEnd(session, before);
  await result(session, last, git(shop, 'rev-parse', 'main'));
  briefs(last.total);
}

function cleanUp() {
  for (const pid of [server?.pid, hostPid()]) if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
  if (process.argv.includes('--keep')) say(`Kept ${home}`);
  else rmSync(home, { recursive: true, force: true });
}
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    cleanUp();
    process.exit(1);
  });
const timer = setTimeout(() => {
  say(`FAIL took longer than ${LIMIT_MS / 1000} s`);
  cleanUp();
  process.exit(1);
}, LIMIT_MS);

try {
  await run();
} catch (err) {
  check(false, String(err));
}
clearTimeout(timer);
cleanUp();
say(failed ? `\n${failed} failed` : '\nAll as it should be');
process.exit(failed ? 1 : 0);
