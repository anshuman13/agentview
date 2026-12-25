import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { waitFor } from '../../../../../../testing.js';
import { sh } from '../../../../workspace/testRepo.js';
import { AgentSession } from '../../../session.js';
import { newBuild } from '../engine.js';
import { addItems } from '../record.js';
import { BuildRunner, type EngineBuild, type RunnerDeps } from '../runner.js';
import { Agent, fakeDriver } from '../testAgent.js';
import type { Build } from '../types.js';

setDefaultTimeout(30_000);

const SPEC = '.mekk/specs/demo.md';
let root: string;
let repo: string;
let runner: BuildRunner;
type Act = (a: Agent, text: string) => unknown;
// What each task's agent does with its prompts, in order. Without one left it does its task.
let acts: Record<number, Act[]>;
// The same for the reviews and the recap, whichever comes next.
let steps: Act[];
let prompts: { task: number; text: string; cwd: string }[];
let sessions: number;
let checkMs: number;

const git = (...args: string[]) => sh(repo, ...args).trim();
const file = (name: string) => readFileSync(path.join(repo, name), 'utf8');
const put = (name: string, text: string) => writeFileSync(path.join(repo, name), text);
const lines = (name: string) =>
  existsSync(path.join(root, name)) ? readFileSync(path.join(root, name), 'utf8').trim().split('\n') : [];
const saved = () => JSON.parse(readFileSync(path.join(root, 'build.json'), 'utf8')) as EngineBuild;
const told = (task: number) => prompts.filter((p) => p.task === task).map((p) => p.text);
const trees = () => (existsSync(path.join(root, '.tries')) ? readdirSync(path.join(root, '.tries')).sort() : []);
const branches = () => git('branch', '--list', 'mekk/*', '--format=%(refname:short)');
const until = (check: () => void) => waitFor(check, { timeout: 15_000, interval: 10 });
const status = (want: string) => until(() => expect(runner.state.status as string).toBe(want));
const step = (n: number, want: string) => until(() => expect(runner.state.tasks[n - 1].step as string).toBe(want));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const deps: RunnerDeps = {
  write: (b) => writeFileSync(path.join(root, 'build.json'), JSON.stringify(b)),
  async open(_b, task, cwd, link, resume) {
    const given = (a: Agent, text: string) => {
      prompts.push({ task, text, cwd });
      const act = acts[task]?.shift();
      return () => {
        if (a.kind !== 'task') return (steps.shift() ?? ((x, t) => x.handIn(t)))(a, text);
        if (act) return act(a, text);
        return existsSync(path.join(cwd, `${task}.txt`)) ? a.finish() : a.doTask(`${task}.txt`);
      };
    };
    const id = resume ?? `s${++sessions}`;
    return new AgentSession(cwd, (h) => fakeDriver(new Agent(h, id, cwd), given), resume ?? null, link);
  },
  closed: () => undefined,
  get checkMs() {
    return checkMs;
  },
};

// A check that does nothing on the piece of a task, only on a merged feature.
const merged = (check: string) => `[ -n "$MEKK_SINCE" ] || { ${check}; }`;

const writeSpec = (check: string, tasks: number) =>
  put(
    SPEC,
    `Goal: demo\nFinal check: \`${check}\`\n\n## Tasks\n\n${Array.from({ length: tasks }, (_, i) => `- [ ] Part ${i + 1}\n`).join('')}`,
  );

// Its tasks share no file by name, so all of them run at once.
function start(check: string, tasks = 2, atOnce = tasks, more: Partial<Build> = {}) {
  writeSpec(check, tasks);
  const list = Array.from({ length: tasks }, (_, i) => ({ text: `Part ${i + 1}`, files: [`${i + 1}.txt`] }));
  const b: EngineBuild = {
    id: 'abcd-1',
    cwd: repo,
    home: repo,
    chat: 'c',
    title: 'Demo',
    startedAt: 1,
    spec: SPEC,
    provider: 'claude',
    runtime: 'claude-sdk',
    branch: 'main',
    bases: {},
    build: { ...newBuild(list, atOnce, check), ...more },
  };
  runner = new BuildRunner(b, deps);
  runner.send({ kind: 'begin' });
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'lane-')));
  repo = path.join(root, 'repo');
  mkdirSync(path.join(repo, '.mekk/specs'), { recursive: true });
  put('.gitignore', '.mekk/\nnode_modules/\n');
  put('shared.txt', 'one\n');
  put('mine.txt', 'a\n');
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.email', 'build@example.invalid'],
    ['user.name', 'Build'],
    ['core.hooksPath', '/dev/null'],
  ])
    git('config', key, value);
  git('add', '-A');
  git('commit', '-q', '-m', 'Start');
  acts = {};
  steps = [];
  prompts = [];
  sessions = 0;
  checkMs = 20_000;
});
afterEach(() => {
  runner.close();
  rmSync(root, { recursive: true, force: true });
});

test('two tasks at once are merged in turn and checked once together, and their worktrees and branches go', async () => {
  // The check writes down which tasks it saw, and where.
  start(merged(`ls [0-9].txt | tr '\\n' ' ' >> ../seen && pwd >> ../seen`));
  await until(() => expect(prompts).toHaveLength(2));
  expect(new Set(prompts.map((p) => p.cwd)).size).toBe(2);
  expect(prompts.map((p) => p.cwd)).not.toContain(repo);
  expect(prompts[0].text).toContain('git worktree of your own');
  await status('done');
  expect(lines('seen')).toEqual([`1.txt 2.txt ${repo}`]);
  expect([file('1.txt'), file('2.txt'), git('status', '--porcelain')]).toEqual(['1.txt', '2.txt', '']);
  expect(file(SPEC)).toContain('- [x] Part 1\n- [x] Part 2');
  // The notes name commits that are on the branch.
  for (const t of runner.state.tasks) {
    expect(file('.mekk/specs/demo.notes.md')).toContain(`## Task ${t.n}: Part ${t.n}, ${t.commits[0]}`);
    git('merge-base', '--is-ancestor', t.commits[0], 'main');
  }
  await until(() => expect([trees(), branches(), saved().trees]).toEqual([[], '', {}]));
});

test('a conflict goes back to the same agent, which solves it', async () => {
  let go = () => undefined as unknown;
  acts[1] = [(a) => a.doTask('shared.txt', 'from 1\n')];
  acts[2] = [
    (a) => {
      go = () => a.doTask('shared.txt', 'from 2\n');
    },
    (a, text) => {
      const merge = /`git (merge \w+)`/.exec(text)?.[1].split(' ') ?? [];
      expect(() => a.git(...merge)).toThrow();
      a.commit('shared.txt', 'from 1 and 2\n');
      return a.finish();
    },
  ];
  start('true');
  await step(1, 'done');
  go();
  await status('done');
  expect(told(2)[1]).toContain("conflicts with the build's branch in shared.txt");
  expect(file('shared.txt')).toBe('from 1 and 2\n');
  expect(runner.state.tasks[1].tries).toHaveLength(1);
  // The other task's commit is not counted as its own.
  expect(runner.state.tasks[1].commits).toHaveLength(1);
});

test('a failed check becomes a task that gets its output, and the check runs again after it', async () => {
  acts[1] = [(a) => a.doTask('1.txt', 'bad')];
  acts[3] = [(a) => a.doTask('1.txt', 'good')];
  const check = merged('echo looked; ! grep bad 1.txt');
  start(check);
  await status('done');
  expect(runner.state.steps?.map((s) => s.out?.result)).toEqual(['failed', 'passed']);
  expect(file(SPEC)).toContain(`- [x] Fix from the final check: \`${check}\` fails\n`);
  expect(file('.mekk/specs/demo.tasks/3.md')).toContain('The end of its output: looked bad');
  // The tasks themselves are over.
  expect([told(1).length, told(2).length, file('1.txt')]).toEqual([1, 1, 'good']);
});

test('a check that hangs is stopped with everything it started', async () => {
  checkMs = 1500;
  acts[2] = [() => undefined];
  // One child stays in the group and ignores the signal, one leaves for a session of its own.
  const own = `perl -e 'use POSIX; setsid(); open F, ">>", "../pids"; print F "$$\\n"; close F; sleep 60'`;
  start(
    merged(`sh -c 'trap "" TERM; echo $$ >> ../pids; while :; do sleep 1; done' & ${own} & echo waiting; wait`),
    1,
    2,
  );
  await until(() => expect(told(2)).toHaveLength(1));
  expect(file(SPEC)).toContain('The end of its output: waiting');
  expect(lines('pids')).toHaveLength(2);
  await until(() => expect(lines('pids').map(Number).filter(alive)).toEqual([]));
});

test('a changed check command asks again, and only the approved one runs', async () => {
  const old = 'echo old >> ../ran';
  const changed = 'echo new >> ../ran';
  acts[1] = [
    (a) => {
      writeSpec(changed, 2);
      return a.doTask('1.txt');
    },
  ];
  acts[2] = [() => undefined];
  start(old);
  await until(() => expect(runner.state.ask?.needs.example).toContain(changed));
  expect(lines('ran')).toEqual([]);
  expect(git('log', '--format=%s')).toBe('Start');
  // An answer to another command than the one asked about approves nothing.
  runner.send({ kind: 'check_answer', line: 'rm -rf x', run: true });
  await Bun.sleep(50);
  expect(lines('ran')).toEqual([]);
  runner.send({ kind: 'check_answer', line: changed, run: false });
  await step(1, 'done');
  writeSpec(changed.replace('new', 'newer'), 2);
  runner.send({ kind: 'message', task: 2, text: 'Go' });
  await until(() => expect(runner.state.ask?.line).toContain('newer'));
  runner.send({ kind: 'check_answer', line: runner.state.ask?.line, run: true });
  await status('done');
  expect(lines('ran')).toEqual(['newer']);
});

test('your uncommitted changes in the checkout stay as they are', async () => {
  const mine = () => [git('status', '--porcelain'), git('diff'), git('diff', '--cached'), file('loose.txt')];
  put('mine.txt', 'staged\n');
  git('add', 'mine.txt');
  put('mine.txt', 'staged\nand not staged\n');
  put('loose.txt', 'untracked');
  const before = mine();
  // This one changes the file you are working on.
  acts[2] = [(a) => a.doTask('mine.txt', 'theirs\n')];
  start('true');
  await step(1, 'done');
  await step(2, 'blocked');
  expect(mine()).toEqual(before);
  expect(runner.state.tasks[1].needs?.text).toContain('your uncommitted changes in mine.txt are in the way');
  expect(told(2)).toHaveLength(1);
  git('commit', '-qam', 'Mine');
  acts[2] = [
    (a) => {
      a.git('merge', '-q', '-X', 'ours', 'main');
      return a.finish();
    },
  ];
  runner.send({ kind: 'answer', task: 2, text: 'I committed them' });
  await status('done');
  expect(told(2).slice(1)).toEqual([
    expect.stringMatching(/^Not merged yet\.[\s\S]*\n\nMessage from the user:\nI committed them$/),
  ]);
  expect(file('mine.txt')).toBe('theirs\n');
  expect(file('loose.txt')).toBe('untracked');
});

test('nothing is merged while the folder is on another branch', async () => {
  git('switch', '-q', '-c', 'other');
  acts[2] = [() => undefined];
  start('true');
  await step(1, 'blocked');
  expect(runner.state.tasks[0].needs?.text).toContain('no longer on main');
  expect(git('log', '--format=%s', 'other')).toBe('Start');
});

test('a restart during a check runs it again on the same commit, and ends the old one', async () => {
  start(merged('echo $$ >> ../pids; [ -f ../go ] || sleep 60'), 1, 2);
  await until(() => expect(lines('pids')).toHaveLength(1));
  const head = git('rev-parse', 'HEAD');
  runner.close();
  writeFileSync(path.join(root, 'go'), '');
  runner = new BuildRunner(saved(), deps);
  runner.send({ kind: 'restart' });
  await status('done');
  expect(git('rev-parse', 'HEAD')).toBe(head);
  expect(lines('pids')).toHaveLength(2);
  await until(() => expect(alive(Number(lines('pids')[0]))).toBe(false));
});

test('a stop ends a running check', async () => {
  start(merged('echo $$ >> ../pids; sleep 60'), 1, 2);
  await until(() => expect(lines('pids')).toHaveLength(1));
  runner.send({ kind: 'stop' });
  await until(() => expect(alive(Number(lines('pids')[0]))).toBe(false));
  await until(() => expect(trees()).toEqual([]));
  expect(file('1.txt')).toBe('1.txt');
});

test('a stop ends the check of a task that is finished, and nothing is committed', async () => {
  acts[1] = [
    (a) => {
      a.write('1.txt');
      return a.finish();
    },
  ];
  start('echo $$ >> ../pids; sleep 60', 1, 2);
  await until(() => expect(lines('.tries/pids')).toHaveLength(1));
  runner.send({ kind: 'stop' });
  await until(() => expect(alive(Number(lines('.tries/pids')[0]))).toBe(false));
  expect(git('log', '--all', '--format=%s')).toBe('Start');
});

test('a stop keeps work that is not merged', async () => {
  acts[2] = [
    (a) => {
      a.commit('2.txt');
      a.works();
    },
  ];
  start('true');
  await step(1, 'done');
  await until(() => expect(trees()).toEqual(['repo-demo-abcd-task-2']));
  runner.send({ kind: 'stop' });
  await until(() => expect(runner.state.tasks[1].agent).toBe('off'));
  await Bun.sleep(100);
  expect(branches()).toBe('mekk/demo-abcd-task-2');
  // Once you merge it yourself, the next start of the host removes it.
  git('merge', '-q', 'mekk/demo-abcd-task-2');
  runner.close();
  runner = new BuildRunner(saved(), deps);
  runner.send({ kind: 'restart' });
  await until(() => expect(trees()).toEqual([]));
});

test('a stop after the end changes nothing, and work added later is still merged', async () => {
  start('true', 1);
  await status('done');
  runner.send({ kind: 'stop' });
  await runner.add('Part 2', ['2.txt']);
  await step(2, 'done');
  await status('done');
  expect(file('2.txt')).toBe('2.txt');
});

test('what a task did not commit is checked and committed by the build', async () => {
  acts[1] = [
    (a) => {
      a.write('1.txt', 'wrong');
      return a.finish();
    },
    (a) => {
      a.write('1.txt', 'right');
      return a.finish();
    },
  ];
  start('! grep -q wrong 1.txt', 1, 2);
  await status('done');
  expect(prompts[1].text).toMatch(/^Not done yet: .*failed with code 1/);
  expect(file('1.txt')).toBe('right');
  expect(git('log', '-1', '--format=%s', '--', '1.txt')).toBe('Part 1');
});

test('a worktree whose folder is gone comes back with its commits', async () => {
  acts[1] = [
    (a) => {
      a.commit('1.txt');
      rmSync(a.cwd, { recursive: true, force: true });
      a.ends({ text: 'gone', passing: 'gone' });
    },
    (a) => a.finish(),
  ];
  start('true', 1, 2);
  await until(() => expect(runner.state.tasks[0].waitUntil).toBeDefined());
  runner.send({ kind: 'resume' });
  await status('done');
  expect(file('1.txt')).toBe('1.txt');
});

test('the brief says to install packages only when the worktree has none', async () => {
  put('package.json', '{"dependencies":{"x":"1"}}');
  git('add', '-A');
  git('commit', '-q', '-m', 'Packages');
  start('true', 1, 2);
  await status('done');
  expect(told(1)[0]).toContain('install them first');
  await until(() => expect([trees(), branches(), saved().trees]).toEqual([[], '', {}]));
  runner.close();
  mkdirSync(path.join(repo, 'node_modules/x'), { recursive: true });
  acts[1] = [() => undefined];
  start('true', 1, 2);
  await until(() => expect(told(1)).toHaveLength(2));
  expect(told(1)[1]).not.toContain('install them first');
});

test('with one at a time, a task goes to a worktree only while another waits in the folder', async () => {
  acts[1] = [
    (a) => {
      a.write('half.txt');
      a.blocked();
      a.ends();
    },
    (a) => {
      a.works();
      a.commit('half.txt');
      return a.finish();
    },
  ];
  start('true', 2, 1);
  await step(2, 'done');
  expect(prompts.map((p) => p.cwd === repo)).toEqual([true, false]);
  runner.send({ kind: 'answer', task: 1, text: 'Red' });
  await status('done');
  expect(runner.state.tasks.map((t) => t.commits.length)).toEqual([1, 1]);
});

test('each feature is checked once and reviewed by a fresh agent, and a commit that was checked is not checked twice', async () => {
  acts[2] = [
    async (a) => {
      await a.host.task?.done({ summary: 'Looked', noCommit: 'nothing to change' });
      a.ends();
    },
  ];
  const features = [
    { id: 'a', name: 'First', text: 'It pays back.', tasks: [1] },
    { id: 'b', name: 'Second', tasks: [2] },
  ];
  start('echo x >> ../ran', 2, 2, { final: true, features });
  await status('done');
  // The second feature left the commit as it was.
  expect(lines('ran')).toHaveLength(1);
  expect(runner.state.steps?.map((s) => [s.kind, s.feature, s.out?.result])).toEqual([
    ['check', 'a', 'passed'],
    ['review', 'a', undefined],
    ['check', 'b', 'passed'],
    ['recap', undefined, undefined],
  ]);
  const [review] = told(1002);
  expect(review).toStartWith(
    'Every task of the feature "First" is merged. Review it as a whole. What it does: It pays back.',
  );
  expect(review).toContain('passed on this commit');
  expect(review).toContain(`- Task 1, Part 1: ${runner.state.tasks[0].commits[0]}`);
  expect(review).not.toContain('Task 2');
});

test('the next feature is built in a worktree while a review waits for a permission', async () => {
  const answered = new AbortController();
  steps.push(async (a, text) => {
    await a.host.canUseTool('Bash', { command: 'open the app' }, { signal: answered.signal });
    a.handIn(text);
  });
  const features = [
    { id: 'a', name: 'First', tasks: [1] },
    { id: 'b', name: 'Second', tasks: [2] },
  ];
  start('true', 2, 1, { final: true, features });
  await step(2, 'done');
  expect(runner.state.steps?.[1]).toMatchObject({ kind: 'review', feature: 'a', step: 'build', asks: true });
  expect(prompts.find((p) => p.task === 2)?.cwd).toContain('.tries');
  expect(git('ls-files')).toContain('2.txt');
  answered.abort();
  await status('done');
});

test('the review after a fix is told what was sent back', async () => {
  steps.push((a, text) => a.handIn(text, { findings: [{ serious: true, text: '1.txt:1 pays twice' }] }));
  start('true', 1, 2, { final: true });
  await status('done');
  const second = told(1004)[0];
  expect(second).toContain('- Task 2, Fix from the final check: 1.txt:1 pays twice');
  expect(second).not.toContain('- Task 1,');
  expect(second).toContain('Hand in again only what is still wrong:\n- 1.txt:1 pays twice');
});

test('a task for the spec that was written just before a restart is not written twice', async () => {
  acts[1] = [() => undefined];
  start('true', 1);
  const items = [{ id: 1, text: 'Fix it', files: ['a.ts'] }];
  expect(await addItems(saved(), items)).toEqual(await addItems(saved(), items));
  expect(file(SPEC).match(/- \[ \] Fix it\n {2}Files: `a.ts`/g)).toHaveLength(1);
});

test('work the build found is taken out in one commit, and stays out after a restart', async () => {
  const found = { id: 'day', name: 'Show the day', tasks: [2, 3], found: { why: 'No day' } };
  acts[2] = [(a) => a.doTask('shared.txt', 'two\n')];
  acts[3] = [
    async (a) => {
      a.commit('3.txt');
      await a.doTask('shared.txt', 'three\n');
    },
  ];
  start('true', 3, 1, { features: [{ id: 'own', name: 'Mine', tasks: [1] }, found] });
  await status('done');
  const before = git('rev-parse', 'HEAD');

  // Your own change to the same file is not touched.
  put('shared.txt', 'mine\n');
  await expect(runner.takeOut('day')).rejects.toThrow('your uncommitted changes in shared.txt are in the way');
  expect(file('shared.txt')).toBe('mine\n');
  git('checkout', 'shared.txt');
  put('mine.txt', 'my change\n');

  await runner.takeOut('day');
  expect([git('rev-parse', 'HEAD^'), git('log', '-1', '--format=%s')]).toEqual([before, 'Remove Show the day']);
  expect([file('shared.txt'), file('1.txt'), file('mine.txt')]).toEqual(['one\n', '1.txt', 'my change\n']);
  expect(existsSync(path.join(repo, '3.txt'))).toBe(false);

  const after = git('rev-parse', 'HEAD');
  runner.close();
  runner = new BuildRunner(saved(), deps);
  runner.send({ kind: 'restart' });
  expect(runner.state.features[1].found).toEqual({ why: 'No day', out: true });
  await runner.takeOut('day');
  expect(git('rev-parse', 'HEAD')).toBe(after);
});

test('work the build found stays when later work changed the same lines', async () => {
  const found = { id: 'day', name: 'Show the day', tasks: [1], found: { why: 'No day' } };
  acts[1] = [(a) => a.doTask('shared.txt', 'two\n')];
  acts[2] = [(a) => a.doTask('shared.txt', 'three\n')];
  start('true', 2, 1, { features: [found, { id: 'own', name: 'Mine', tasks: [2] }] });
  await status('done');
  const before = git('rev-parse', 'HEAD');
  await expect(runner.takeOut('day')).rejects.toThrow('Later work changed the same lines in shared.txt');
  expect(git('rev-parse', 'HEAD')).toBe(before);
  expect([file('shared.txt'), runner.state.features[0].found]).toEqual(['three\n', { why: 'No day' }]);
});
