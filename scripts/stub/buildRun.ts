// A test build with three tasks and two helpers: the server's real chat, driver and build loop on a scripted Claude
// (claude.ts), in a temp home and a temp repo. Prints when each task ran and what a pause stopped, and fails when the
// build did not follow the rules for helpers.
//   bun scripts/stub/buildRun.ts
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseBuild } from '../../shared/build/build';
import type { AgentSession } from '../../server/src/session/session';
import { git, stubQuery, type Script } from './claude';

const SPEC = '.agentview/specs/parts.md';
// The second helper outlasts the first one and the task that follows it.
const SECONDS = { 1: 3, 2: 8, 3: 3 };
const LIMIT_MS = 30_000;
const HOME = 'AGENTVIEW_STUB_BUILD';

// Every state path follows HOME, which Bun reads once at its start, so the run is a process of its own with nothing
// from this one's environment but PATH.
function inTempHome() {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'agentview-build-run-')));
  const state = path.join(home, '.agentview');
  mkdirSync(state);
  mkdirSync(path.join(home, '.claude'));
  const login = JSON.stringify({ oauthAccount: {}, hasCompletedOnboarding: true });
  for (const file of ['.claude.json', '.claude/.claude.json']) writeFileSync(path.join(home, file), login);
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: home,
    [HOME]: home,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    AGENTVIEW_LIMITS_DIR: state,
    AGENTVIEW_FINDINGS_DIR: state,
    AGENTVIEW_FEATURE_USE: path.join(state, 'feature-use.json'),
    AGENTVIEW_SETTINGS: path.join(state, 'settings.json'),
    ASSISTANT_HUB: 'http://127.0.0.1:1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
  const run = Bun.spawnSync([process.execPath, import.meta.path], { env, stdout: 'inherit', stderr: 'inherit' });
  rmSync(home, { recursive: true, force: true });
  return run.exitCode;
}

function repo(home: string, name: string) {
  const cwd = path.join(home, name, 'repo');
  mkdirSync(path.join(cwd, path.dirname(SPEC)), { recursive: true });
  const tasks = [1, 2, 3].map((n) => `- [ ] Write part ${n}\n  Files: \`part${n}.txt\`.\n`).join('');
  writeFileSync(path.join(cwd, SPEC), `# Parts\nGoal: three files.\nFinal check: skip\n\n## Tasks\n${tasks}`);
  writeFileSync(path.join(cwd, '.gitignore'), '.agentview\n');
  git(cwd, 'init', '-q');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', 'Start');
  return cwd;
}

let failed = 0;
function check(ok: boolean, what: string) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
}

async function until(what: string, done: () => boolean) {
  const end = Date.now() + LIMIT_MS;
  while (!done()) {
    if (Date.now() > end) throw new Error(`Waited ${LIMIT_MS / 1000} s for ${what}`);
    await Bun.sleep(20);
  }
}

const clock = (at: number) => `${new Date(at).toTimeString().slice(0, 8)}.${String(at % 1000).padStart(3, '0')}`;

// The builds run side by side, each in its own repo, which tells a scripted Claude which one it belongs to.
const scripts = new Map<string, Script>();
type Open = (cwd: string) => AgentSession;

function build(open: Open, home: string, name: string) {
  const marks: Script['marks'] = [];
  const cwd = repo(home, name);
  scripts.set(cwd, { spec: SPEC, seconds: SECONDS, marks });
  const chat = open(cwd);
  const line = `/build auto helpers 2 ${SPEC}`;
  const args = parseBuild(line);
  if (!args || args === 'usage') throw new Error(`Not a build: ${line}`);
  chat.build.start(line, args);
  return {
    chat,
    at: (what: string, task: number) => marks.find((m) => m.what === what && m.task === task)?.at ?? 0,
    count: (what: string) => marks.filter((m) => m.what === what).length,
    run: () => chat.runs.list().at(-1),
    show: () => {
      console.log(`\n${name}`);
      for (const m of marks) console.log(`  ${clock(m.at)}  ${m.task ? `task ${m.task}: ` : ''}${m.what}`);
    },
  };
}

type Build = ReturnType<typeof build>;

async function wait(b: Build, what: string, done: () => boolean) {
  try {
    await until(what, done);
  } finally {
    b.show();
  }
}

async function wholeBuild(open: Open, home: string) {
  const b = build(open, home, 'Whole build');
  const { chat, at, count, run } = b;
  await wait(b, 'the build to end', () => run()?.state === 'done');
  const [one, two, three] = [1, 2, 3].map((n) => ({ from: at('helper starts', n), to: at('helper ends', n) }));
  check(one.from > 0 && two.from > 0 && two.from < one.to, 'tasks 1 and 2 run side by side');
  check(three.from >= one.to && three.from - one.to < 2000, 'task 3 starts within 2 s of the end of task 1');
  check(three.from > 0 && three.from < two.to, 'task 3 does not wait for task 2');
  const commands = chat.state.events.flatMap((e) =>
    e.kind === 'tool_use' && !e.parent && e.name === 'Bash' ? [String(e.input.command)] : [],
  );
  check(commands.length === 3 && !commands.some((c) => /\bsleep\b/.test(c)), 'the main agent runs no sleep');
  const waits = chat.state.events.some((e) => e.kind === 'status' && e.text === 'Waiting for 2 helpers');
  check(waits, 'the turn ends and the chat waits for 2 helpers');
  check(count('turn starts: /clear') === 1, 'one context for all three tasks');
  const proofs = run()?.proofs ?? [];
  check(proofs.length === 3 && proofs.every((p) => p.commits.length === 1), 'each task has its own commit');
  chat.close();
}

async function pausedBuild(open: Open, home: string, name: string, pause: (chat: AgentSession) => unknown) {
  const b = build(open, home, name);
  const { chat, count, run } = b;
  await until('the chat to wait for its helpers', () => chat.build.helpers.waiting);
  const asked = Date.now();
  await pause(chat);
  // Longer than any helper would have run, and than the server takes to wake the chat.
  const quiet = (Math.max(...Object.values(SECONDS)) + 1) * 1000;
  await wait(b, 'the pause to hold', () => Date.now() > asked + quiet);
  check(count('helper stopped') === 2 && count('helper ends') === 0, 'the pause stops both helpers');
  check(count('helper starts') === 2 && count('merged') === 0, 'nothing starts or is merged after it');
  check(!chat.state.session.running, 'the chat is idle');
  check(run()?.state === 'paused' && run()?.why === 'Paused by you', 'the build stays "Paused by you"');
  chat.close();
}

async function main(home: string) {
  const sdk = '@anthropic-ai/claude-agent-sdk';
  const real = await import(Bun.resolveSync(sdk, path.join(import.meta.dir, '../../server/src')));
  const query = (q: Parameters<typeof stubQuery>[1]) => {
    const script = scripts.get(q.options.cwd);
    if (!script) throw new Error(`No test build in ${q.options.cwd}`);
    return stubQuery(script, q);
  };
  Bun.plugin({
    name: 'stub-claude',
    setup: (b) => {
      b.module(sdk, () => ({
        exports: { ...real, query },
        loader: 'object',
      }));
    },
  });
  // Loaded after the plugin, so the driver gets the scripted query.
  const { AgentSession: Session } = await import('../../server/src/session/session');
  const { claudeDriver } = await import('../../server/src/agent/claude/driver');
  const open: Open = (cwd) => new Session(cwd, claudeDriver(cwd, { account: 'main' }));
  const typed = { after: false, more: false };
  await Promise.all([
    wholeBuild(open, home),
    pausedBuild(open, home, 'Stop button', (chat) => chat.stop()),
    pausedBuild(open, home, 'Typed pause', (chat) => chat.build.askedToPause('pause', typed)),
  ]);
  console.log(failed ? `\n${failed} failed` : '\nAll as it should be');
  return failed ? 1 : 0;
}

const tempHome = process.env[HOME];
process.exit(tempHome ? await main(tempHome) : inTempHome());
