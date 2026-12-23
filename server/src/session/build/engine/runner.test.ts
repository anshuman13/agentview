import { afterEach, beforeEach, expect, test, vi } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { waitFor } from '../../../../../testing.js';
import type { AgentDriver, AgentHost, TaskLink } from '../../../agent/types.js';
import { AgentSession } from '../../session.js';
import { newBuild } from './engine.js';
import { BuildRunner, type EngineBuild, type RunnerDeps } from './runner.js';
import { SessionLost } from './taskAgent.js';

const SPEC = '.mekk/specs/demo.md';
let root: string;
let saved: string;
let runner: BuildRunner;
// Every prompt an agent got: the session it went to and the text.
let prompts: { session: string; text: string }[];
let open: Set<AgentSession>;
let sessions: number;
// What the agent does with a prompt. Without an entry it does its task.
let script: ((a: Agent, text: string) => unknown)[];
let gone: Set<string>;

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const file = (name: string) => readFileSync(path.join(root, name), 'utf8');
const onDisk = () => JSON.parse(readFileSync(saved, 'utf8')) as EngineBuild;

class Agent {
  constructor(
    private host: AgentHost,
    readonly session: string,
  ) {}

  private get link() {
    return this.host.task as TaskLink;
  }

  commit(name: string) {
    writeFileSync(path.join(root, name), name);
    git('add', name);
    git('commit', '-q', '-m', `Add ${name}`);
  }
  works = () =>
    this.host.pushEvent({
      id: crypto.randomUUID(),
      kind: 'assistant',
      text: 'Working',
      streaming: false,
      at: Date.now(),
    });
  done = () => this.link.done({ summary: `Did it in ${this.session}`, works: 'You can see it' });
  blocked = () =>
    this.link.blocked({
      question: 'Which colour?',
      answers: [
        { text: 'Red', result: 'It stands out' },
        { text: 'Grey', result: 'It is calm' },
      ],
    });
  ends = (failed?: { text: string; passing?: string }) =>
    this.host.turnResult({
      id: crypto.randomUUID(),
      ok: !failed,
      isError: Boolean(failed),
      text: failed?.text ?? 'ok',
      passing: failed?.passing,
    });
  async doTask() {
    this.works();
    this.commit(`${this.session}.txt`);
    await this.done();
    this.ends();
  }
}

function fakeDriver(host: AgentHost, session: string) {
  const agent = new Agent(host, session);
  return {
    provider: 'claude',
    account: 'main',
    capabilities: {},
    instructionFiles: [],
    unattended: false,
    attached: true,
    accounts: () => [],
    limitHit: () => null,
    start: () => undefined,
    send(text: string) {
      prompts.push({ session, text });
      setImmediate(() => {
        host.setSession({ sessionId: session });
        void (script.shift() ?? ((a) => a.doTask()))(agent, text);
      });
    },
    interrupt: async () => agent.ends(),
    dropInput: () => 0,
    loadHistory: async () => null,
    settled: () => undefined,
    watchHistory: () => undefined,
    kill: () => undefined,
    close: () => undefined,
  } as unknown as AgentDriver;
}

const deps: RunnerDeps = {
  write: (b) => writeFileSync(saved, JSON.stringify(b)),
  async open(b, _task, link, resume) {
    if (resume && gone.has(resume)) throw new SessionLost('Its saved session is gone');
    const s = new AgentSession(b.cwd, (h) => fakeDriver(h, resume ?? `s${++sessions}`), resume ?? null, link);
    open.add(s);
    return s;
  },
  closed: (s) => void open.delete(s),
  merge: async () => ({ ok: true, detail: '' }),
  check: async () => ({ ok: true, detail: '' }),
};

const start = (tasks = ['One', 'Two', 'Three']) => {
  writeFileSync(path.join(root, SPEC), `Goal: demo\n\n## Tasks\n\n${tasks.map((t) => `- [ ] ${t}\n`).join('')}`);
  const build = newBuild(
    tasks.map((text) => ({ text, files: [] })),
    1,
  );
  const b: EngineBuild = {
    id: 'b',
    cwd: root,
    spec: SPEC,
    provider: 'claude',
    runtime: 'claude-sdk',
    bases: {},
    build,
  };
  runner = new BuildRunner(b, deps);
  runner.send({ kind: 'begin' });
};
// The host process ends and a new one reads the build from disk.
const restart = () => {
  runner.close();
  runner = new BuildRunner(onDisk(), deps);
  runner.send({ kind: 'restart' });
};
// Lets fake time pass in steps of a second, with room for what the timers start.
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 1000) {
    vi.advanceTimersByTime(Math.min(left, 1000));
    await waitFor(() => undefined);
  }
}
const status = (want: string) =>
  waitFor(() => expect(runner.state.status as string).toBe(want), { timeout: 8000, interval: 5 });
const step = (n: number, want: string) =>
  waitFor(() => expect(runner.state.tasks[n - 1].step as string).toBe(want), { timeout: 8000, interval: 5 });
const briefs = () => prompts.filter((p) => /^Task \d+ of \d+ of a build/.test(p.text)).map((p) => p.text.slice(0, 6));
const whys = () => runner.state.history.map((h) => `${h.did}: ${h.why}`);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'engine-'));
  saved = path.join(root, 'build.json');
  mkdirSync(path.join(root, '.mekk/specs'), { recursive: true });
  writeFileSync(path.join(root, '.gitignore'), '.mekk/\nbuild.json\n');
  git('init', '-q');
  git('config', 'user.email', 'build@example.invalid');
  git('config', 'user.name', 'Build');
  git('config', 'core.hooksPath', '/dev/null');
  git('add', '-A');
  git('commit', '-q', '-m', 'Start');
  prompts = [];
  script = [];
  open = new Set();
  gone = new Set();
  sessions = 0;
});
afterEach(() => {
  runner.close();
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

test('three tasks run in turn, each in its own session with one brief', async () => {
  start();
  await status('done');
  expect(prompts.map((p) => p.session)).toEqual(['s1', 's2', 's3']);
  expect(briefs()).toEqual(['Task 1', 'Task 2', 'Task 3']);
  expect(file('.mekk/specs/demo.tasks/2.md')).toContain('# Task 2 of 3');
  expect(file(SPEC)).toContain('- [x] One\n- [x] Two\n- [x] Three');
  const [first] = git('log', '--reverse', '--format=%h').split('\n').slice(1);
  expect(file('.mekk/specs/demo.notes.md')).toContain(
    `## Task 1: One, ${first}\n- Did it in s1\n- Works now: You can see it\n`,
  );
  await waitFor(() => expect(open.size).toBe(0));
});

test('a turn that ends early gets one short line, not the brief', async () => {
  start();
  script.push((a) => a.ends());
  await status('done');
  expect(briefs()).toEqual(['Task 1', 'Task 2', 'Task 3']);
  expect(prompts[1]).toMatchObject({ session: 's1', text: expect.stringContaining('without calling task_done') });
});

test('task_done without a commit is refused, and takes a reason instead', async () => {
  let answer = '';
  script.push(async (a) => {
    answer = (await a.done()) ?? '';
    await a.doTask();
  });
  start(['One']);
  await status('done');
  expect(answer).toContain('no commit');
  expect(runner.state.tasks[0].commits).toHaveLength(1);
});

test('a restart in the middle of a turn resumes the same session', async () => {
  script.push((a) => a.works());
  start();
  await waitFor(() => expect(onDisk().build.tasks[0].tries[0]?.session).toBe('s1'));
  restart();
  await status('done');
  expect(prompts.map((p) => p.session)).toEqual(['s1', 's1', 's2', 's3']);
  expect(prompts[1].text).toStartWith('Mekk restarted.');
  expect(briefs()).toEqual(['Task 1', 'Task 2', 'Task 3']);
});

test('a dropped connection resumes the same session after a wait', async () => {
  vi.useFakeTimers({ now: Date.now() });
  script.push((a) => a.ends({ text: 'API Error', passing: 'connection failed' }));
  start();
  await waitFor(() => expect(runner.state.tasks[0].waitUntil).toBeDefined(), { timeout: 8000 });
  expect(open.size).toBe(0);
  await pass(61_000);
  await status('done');
  expect(prompts.map((p) => p.session)).toEqual(['s1', 's1', 's2', 's3']);
  expect(briefs()).toEqual(['Task 1', 'Task 2', 'Task 3']);
  expect(whys()).toContain('Resumed task 1: Its agent or connection was lost');
});

test('a session the provider cannot resume gives a new try, and the history says so', async () => {
  script.push((a) => a.works());
  start();
  await waitFor(() => expect(onDisk().build.tasks[0].tries[0]?.session).toBe('s1'));
  gone.add('s1');
  restart();
  await status('done');
  expect(briefs()).toEqual(['Task 1', 'Task 1', 'Task 2', 'Task 3']);
  expect(whys()).toContain('Task 1 lost its session: Its saved session is gone');
  expect(whys()).toContain('Started task 1: Its last session could not be resumed');
});

test('a question waits, and its answer goes to the same agent', async () => {
  script.push((a) => {
    a.blocked();
    a.ends();
  });
  start(['One']);
  await step(1, 'blocked');
  expect(runner.state.tasks[0].needs).toMatchObject({ text: 'Which colour?', answers: [{ text: 'Red' }, {}] });
  runner.send({ kind: 'answer', task: 1, text: '/clear Red' });
  await status('done');
  expect(prompts[1]).toEqual({ session: 's1', text: 'Message from the user:\n/clear Red' });
  expect(runner.state.tasks[0].owed).toEqual([]);
});

test('a usage limit ends the agent and resumes it after the reset', async () => {
  vi.useFakeTimers({ now: Date.now() });
  const reset = Date.now() + 5 * 60_000;
  script.push((a) => {
    (a as unknown as { host: AgentHost }).host.limit(reset);
    a.ends({ text: 'limit' });
  });
  start(['One']);
  await waitFor(() => expect(runner.state.hold).toBe(reset + 60_000), { timeout: 8000 });
  await pass(5 * 60_000);
  expect(prompts).toHaveLength(1);
  await pass(61_000);
  await status('done');
  expect(prompts.map((p) => p.session)).toEqual(['s1', 's1']);
});

test('8 minutes without activity stops the agent and resumes it once', async () => {
  vi.useFakeTimers({ now: Date.now() });
  script.push((a) => a.works());
  start(['One']);
  await waitFor(() => expect(runner.state.tasks[0].tries[0]?.session).toBe('s1'), { timeout: 8000 });
  await pass(9 * 60_000);
  await status('done');
  expect(prompts.map((p) => p.session)).toEqual(['s1', 's1']);
  expect(prompts[1].text).toStartWith('You showed no activity');
});

test('nothing runs while the state cannot be saved', async () => {
  vi.useFakeTimers({ now: Date.now() });
  const { write } = deps;
  deps.write = () => {
    throw new Error('disk full');
  };
  try {
    start(['One']);
    await pass(1000);
    expect(prompts).toEqual([]);
  } finally {
    deps.write = write;
  }
  await pass(10_000);
  await status('done');
  expect(briefs()).toEqual(['Task 1']);
});

test('no new task starts while Mekk waits to restart', async () => {
  let go = () => undefined as unknown;
  script.push((a) => {
    go = () => a.doTask();
  });
  start();
  await waitFor(() => expect(prompts).toHaveLength(1));
  runner.send({ kind: 'restarting', on: true });
  go();
  await step(1, 'done');
  await Bun.sleep(20);
  expect(prompts).toHaveLength(1);
  runner.send({ kind: 'restarting', on: false });
  await status('done');
  expect(briefs()).toEqual(['Task 1', 'Task 2', 'Task 3']);
});
