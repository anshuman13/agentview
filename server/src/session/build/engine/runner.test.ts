import { afterEach, beforeEach, expect, test, vi } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { smallTask } from '../../../../../shared/build/plan/testPlan.js';
import { waitFor } from '../../../../../testing.js';
import type { AgentHost } from '../../../agent/types.js';
import { AgentSession } from '../../session.js';
import { plansOf, readPlan } from '../plan/planFiles.js';
import { newBuild } from './engine.js';
import { BuildRunner, type EngineBuild, type RunnerDeps } from './runner.js';
import { SessionLost } from './taskAgent.js';
import { Agent, fakeDriver } from './testAgent.js';
import type { Build } from './types.js';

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

const deps: RunnerDeps = {
  write: (b) => writeFileSync(saved, JSON.stringify(b)),
  async open(_b, _task, cwd, link, resume) {
    if (resume && gone.has(resume)) throw new SessionLost('Its saved session is gone');
    const agent = (h: AgentHost) => new Agent(h, resume ?? `s${++sessions}`, cwd);
    const s = new AgentSession(cwd, (h) => fakeDriver(agent(h), given), resume ?? null, link);
    open.add(s);
    return s;
  },
  closed: (s) => void open.delete(s),
};
const given = (a: Agent, text: string) => {
  prompts.push({ session: a.session, text });
  // Taken now: a test can end before the agent acts, and the next test's script is not for it.
  const act = script.shift() ?? ((x: Agent) => x.doTask());
  return () => act(a, text);
};

const start = (tasks = ['One', 'Two', 'Three'], state: Partial<Build> = {}) => {
  writeFileSync(path.join(root, SPEC), `Goal: demo\n\n## Tasks\n\n${tasks.map((t) => `- [ ] ${t}\n`).join('')}`);
  const build = newBuild(
    tasks.map((text) => ({ text, files: [] })),
    1,
  );
  const b: EngineBuild = {
    id: 'b',
    cwd: root,
    home: root,
    chat: 'c',
    title: 'Demo',
    startedAt: 1,
    spec: SPEC,
    provider: 'claude',
    runtime: 'claude-sdk',
    bases: {},
    build: { ...build, ...state },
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

test('a fix goes on in the session that built it, with a brief of its own', async () => {
  const { tasks } = newBuild(
    ['One', 'Two', 'Fix'].map((text) => ({ text, files: [] })),
    1,
  );
  Object.assign(tasks[2], { fix: true, chat: 1 });
  script.push(
    (a) => a.doTask(),
    (a) => a.doTask(),
    (a) => a.doTask('fix.txt'),
  );
  start(['One', 'Two', 'Fix'], { tasks });
  await status('done');
  expect(prompts.map((p) => p.session)).toEqual(['s1', 's2', 's1']);
  expect(prompts[2].text).toMatch(/^What you built in this chat .* Task 3 of 3 of a build/);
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
  expect(answer).toContain('changed nothing');
  expect(runner.state.tasks[0].commits).toHaveLength(1);
});

test('an agent gets its subtasks one at a time, and only its own files are committed', async () => {
  writeFileSync(path.join(root, 'yours.txt'), 'yours');
  const piece = (name: string) => (a: Agent) => {
    a.write(name);
    return a.finish();
  };
  script.push(piece('a.txt'), (a) => a.works(), piece('b.txt'));
  start(['Parent\n  Subtasks:\n  1. **First** Make a.\n  2. **Second** Make b.']);
  await waitFor(() => expect(prompts).toHaveLength(2), { timeout: 8000 });
  expect(runner.state.tasks[0].ticked).toEqual([1]);
  restart();
  await status('done');
  expect(prompts[0].text).toContain('Build only subtask 1, "First", now.');
  expect(prompts[1].text).toContain('Now build subtask 2, "Second".');
  expect(prompts[2].text).toContain('You are at subtask 2, "Second".');
  expect(git('log', '--reverse', '--format=%s').split('\n').slice(1)).toEqual(['First', 'Second']);
  expect(onDisk().proved).toEqual({ 1: git('rev-parse', 'HEAD') });
  expect(git('status', '--porcelain')).toBe('?? yours.txt');
  expect(runner.state.tasks[0]).toMatchObject({ ticked: [1, 2], summary: 'Did it in s1\nDid it in s1' });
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

// Task 1 gets a message in its turn, and the turn ends before its agent reads it.
async function missed() {
  vi.useFakeTimers({ now: Date.now() });
  let agent: Agent | undefined;
  script.push(
    (a) => {
      agent = a;
      a.works();
    },
    () => undefined,
  );
  start(['One']);
  await waitFor(() => expect(runner.state.tasks[0].tries[0]?.session).toBe('s1'), { timeout: 8000 });
  runner.send({ kind: 'message', task: 1, text: 'Use blue' });
  await waitFor(() => expect(prompts).toHaveLength(2));
  const event = [...open][0].state.events.find((e) => e.kind === 'user' && e.queued);
  agent?.unread.add(event?.id ?? '');
  agent?.ends();
  return { agent: agent as Agent, id: event?.id ?? '' };
}

test('a message the agent had not read when its turn ended gets a turn of its own', async () => {
  const { agent, id } = await missed();
  expect(runner.state.tasks[0]).toMatchObject({ nudged: false, owed: [{ text: 'Use blue' }] });
  agent.unread.delete(id);
  agent.host.turnStarted();
  await agent.doTask();
  await status('done');
  expect(prompts).toHaveLength(2);
});

test('a message no turn starts for goes to the agent again', async () => {
  await missed();
  await pass(9 * 60_000);
  await status('done');
  expect(prompts.map((p) => p.session)).toEqual(['s1', 's1', 's1']);
  expect(prompts[2].text).toContain('Use blue');
});

const label = {
  name: 'Fix the label',
  notice: 'The button says Save.',
  why: 'It says Svae now.',
  what: 'Change the text of the button',
  files: ['label.ts'],
  screens: [],
  done: 'The button says Save',
};

test('until its stop time it looks for more work, builds what it finds and looks again', async () => {
  const none = (a: Agent, text: string) => a.handIn(text);
  script.push(
    (a) => a.doTask(),
    (a, text) => a.handIn(text, { small: label }),
    (a) => a.doTask(),
    none,
    none,
    none,
    () => undefined,
  );
  start(['One'], { until: Date.now() + 3_600_000, more: 'Try the buttons.' });
  await waitFor(() => expect(prompts).toHaveLength(7), { timeout: 4000 });
  expect(runner.state.status).toBe('running');
  expect(runner.state.tasks.map((t) => t.text)).toEqual(['One', 'Fix the label']);
  expect(prompts[1].text).toContain('Try the buttons.');
  expect(prompts[2].text).toStartWith('Task 2 of 2 of a build');
  expect(prompts[3].text).toContain('leave these out:\n- Fix the label');
  expect(file(SPEC)).toContain('- [x] Fix the label\n  Files: `label.ts`\n  What: Change the text of the button\n');
  expect(file('.mekk/specs/demo.tasks/2.md')).toContain('Change the text of the button');
});

test('a new feature it finds is planned, joins the build and is built the same night', async () => {
  const { parts, ...rest } = smallTask();
  const [{ screens: _, ...part }] = parts;
  const plan = { ...rest, parts: [{ ...part, tasks: part.tasks.map((t) => ({ ...t, screens: undefined })) }] };
  const answers: string[] = [];
  script.push(
    (a) => a.doTask(),
    (a, text) => {
      answers.push(a.handIn(text, { planned: { slug: plan.slug, why: 'You sort them by hand' } }));
      answers.push(a.plan({ ...plan, add_to_build: true }));
      a.handIn(text, { planned: { slug: plan.slug, why: 'You sort them by hand' } });
    },
    // The refused call ended its turn, so it is told to finish.
    () => undefined,
    (a) => a.doTask(),
    () => undefined,
  );
  start(['One'], { until: Date.now() + 3_600_000, more: 'Try it.' });
  await waitFor(() => expect(prompts.at(-1)?.text).toContain('leave these out'), { timeout: 4000 });
  expect(answers).toEqual([expect.stringContaining('Not taken'), expect.stringContaining('call look_done')]);
  const made = plan.parts.flatMap((p) => p.tasks.map((t) => t.name));
  expect(runner.state.tasks.slice(1).map((t) => t.step as string)).toEqual(made.map(() => 'done'));
  expect(runner.state.features.at(-1)).toMatchObject({
    name: plan.parts.at(-1)?.name,
    found: { why: 'You sort them by hand' },
  });
  for (const name of made) expect(file(SPEC)).toContain(`- [x] ${name}`);
  expect(readPlan(root, plan.slug)).toMatchObject({ chat: 'c', found: 'b' });
  // It is not the plan the chat waits with.
  expect(plansOf(root, ['c'])).toEqual([]);
});

test('a task you add goes in the spec after what someone else wrote there', async () => {
  let go = () => undefined as unknown;
  script.push((a) => {
    go = () => a.doTask();
  });
  start(['One']);
  await waitFor(() => expect(prompts).toHaveLength(1));
  writeFileSync(path.join(root, SPEC), `${file(SPEC)}- [ ] By hand\n`);
  await runner.add('Added\nlater', ['a.ts']);
  expect(runner.state.tasks.map((t) => t.text)).toEqual(['One', 'By hand', 'Added later']);
  go();
  await status('done');
  expect(file(SPEC)).toContain('- [x] One\n- [x] By hand\n- [x] Added later\n  Files: `a.ts`');
});

test('a usage limit ends the agent and resumes it after the reset', async () => {
  vi.useFakeTimers({ now: Date.now() });
  const reset = Date.now() + 5 * 60_000;
  script.push((a) => {
    a.host.limit(reset);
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

test('output of a background command counts as activity, and a command gone silent is still stopped', async () => {
  vi.useFakeTimers({ now: Date.now() });
  const command = { toolUseId: 'c', tool: 'Bash', description: 'Long tests', shell: true, activeAt: Date.now() };
  script.push((a) => {
    a.works();
    a.running = [command];
    a.ends();
  });
  start(['One']);
  await waitFor(() => expect(runner.state.tasks[0].tries[0]?.session).toBe('s1'), { timeout: 8000 });
  for (let i = 0; i < 4; i++) {
    await pass(5 * 60_000);
    command.activeAt = Date.now();
  }
  expect(prompts).toHaveLength(1);
  await pass(7 * 60_000);
  expect(prompts).toHaveLength(1);
  await pass(2 * 60_000);
  await status('done');
  expect(prompts.map((p) => p.session)).toEqual(['s1', 's1']);
  expect(prompts[1].text).toStartWith('You showed no activity');
});

test("a background helper's work counts as activity", async () => {
  vi.useFakeTimers({ now: Date.now() });
  let agent: Agent | undefined;
  script.push((a) => {
    agent = a;
    a.works();
    a.running = [{ toolUseId: 'h', tool: 'Agent', description: 'Helper' }];
    a.ends();
  });
  start(['One']);
  await waitFor(() => expect(runner.state.tasks[0].tries[0]?.session).toBe('s1'), { timeout: 8000 });
  for (let i = 0; i < 4; i++) {
    await pass(5 * 60_000);
    agent?.host.pushEvent({
      id: `u${i}`,
      kind: 'tool_use',
      name: 'Read',
      input: {},
      summary: '',
      at: Date.now(),
      parent: 'h',
    });
  }
  expect(prompts).toHaveLength(1);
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
