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
import { waitFor } from '../../../../../testing.js';
import { sh } from '../../../workspace/testRepo.js';
import { AgentSession } from '../../session.js';
import { newBuild } from './engine.js';
import { addItems } from './record.js';
import { BuildRunner, type EngineBuild, type RunnerDeps } from './runner.js';
import { Agent, fakeDriver } from './testAgent.js';
import type { Build } from './types.js';

setDefaultTimeout(30_000);

const SPEC = '.mekk/specs/demo.md';
let root: string;
let repo: string;
let runner: BuildRunner;
type Act = (a: Agent, text: string) => unknown;
// What each task's agent does with its prompts, in order. Without one left it does its task.
let acts: Record<number, Act[]>;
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
        if (a.kind !== 'task') return a.handIn(text);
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
  prompts = [];
  sessions = 0;
  checkMs = 20_000;
});
afterEach(() => {
  runner.close();
  rmSync(root, { recursive: true, force: true });
});

test('two tasks at once are merged and checked in turn, and their worktrees and branches go', async () => {
  // Each check writes down which tasks it saw, and that no other one ran beside it.
  start(`mkdir ../lock && ls [0-9].txt | tr '\\n' ' ' >> ../seen && echo >> ../seen && sleep 0.2 && rmdir ../lock`);
  await until(() => expect(prompts).toHaveLength(2));
  expect(new Set(prompts.map((p) => p.cwd)).size).toBe(2);
  expect(prompts.map((p) => p.cwd)).not.toContain(repo);
  expect(prompts[0].text).toContain('git worktree of your own');
  await status('done');
  expect(lines('seen')).toEqual([expect.stringMatching(/^[12]\.txt ?$/), expect.stringMatching(/^1\.txt 2\.txt ?$/)]);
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

test('a failed check goes back to the same agent, with the merge taken out of the branch', async () => {
  let head = '';
  acts[1] = [
    (a) => a.doTask('1.txt', 'bad'),
    (a) => {
      head = git('log', '--format=%s');
      return a.doTask('1.txt', 'good');
    },
  ];
  acts[2] = [() => undefined];
  start('echo looked; ! grep bad 1.txt');
  await step(1, 'done');
  expect(head).toBe('Start');
  expect(told(1)[1]).toContain('The check failed: `echo looked; ! grep bad 1.txt` failed with code 1');
  expect(told(1)[1]).toContain('looked\nbad');
  expect(file('1.txt')).toBe('good');
  expect(runner.state.tasks[0].commits).toHaveLength(2);
});

test('a commit made during a failing check stays, and the task still comes in after its fix', async () => {
  acts[1] = [
    (a) => a.doTask('1.txt', 'bad'),
    (a) => {
      expect(existsSync(path.join(repo, '1.txt'))).toBe(false);
      a.commit('shared.txt', 'theirs\n');
      return a.doTask('fix.txt', 'fixed');
    },
    // Your commit and its own change the same file by now. What it is told to merge still holds its first commit.
    (a, text) => {
      expect(() => a.git('merge', /`git merge (\w+)`/.exec(text)?.[1] ?? '')).toThrow();
      expect(existsSync(path.join(a.cwd, '1.txt'))).toBe(true);
      a.commit('shared.txt', 'both\n');
      return a.finish();
    },
  ];
  acts[2] = [() => undefined];
  start('touch ../running; while [ ! -f ../go ]; do sleep 0.05; done; test -f fix.txt');
  await until(() => expect(existsSync(path.join(root, 'running'))).toBe(true));
  put('mine.txt', 'committed\n');
  put('shared.txt', 'mine\n');
  git('commit', '-qam', 'Mine');
  writeFileSync(path.join(root, 'go'), '');
  await step(1, 'done');
  expect(['1.txt', 'fix.txt', 'mine.txt', 'shared.txt'].map(file)).toEqual(['bad', 'fixed', 'committed\n', 'both\n']);
});

test('a check that hangs is stopped with everything it started', async () => {
  checkMs = 1500;
  acts[1] = [(a) => a.doTask('1.txt'), () => undefined];
  // One child stays in the group and ignores the signal, one leaves for a session of its own.
  const own = `perl -e 'use POSIX; setsid(); open F, ">>", "../pids"; print F "$$\\n"; close F; sleep 60'`;
  start(`sh -c 'trap "" TERM; echo $$ >> ../pids; while :; do sleep 1; done' & ${own} & echo waiting; wait`, 1, 2);
  await until(() => expect(told(1)).toHaveLength(2));
  expect(told(1)[1]).toContain('ran longer than 1.5 seconds and was stopped');
  expect(told(1)[1]).toContain('waiting');
  expect(git('log', '--format=%s')).toBe('Start');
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
  expect(lines('ran')).toEqual(['old']);
  writeSpec(changed.replace('new', 'newer'), 2);
  runner.send({ kind: 'message', task: 2, text: 'Go' });
  await until(() => expect(runner.state.ask?.line).toContain('newer'));
  runner.send({ kind: 'check_answer', line: runner.state.ask?.line, run: true });
  await status('done');
  expect(lines('ran')).toEqual(['old', 'newer']);
});

test('your uncommitted changes in the checkout stay as they are', async () => {
  const mine = () => [git('status', '--porcelain'), git('diff'), git('diff', '--cached'), file('loose.txt')];
  put('mine.txt', 'staged\n');
  git('add', 'mine.txt');
  put('mine.txt', 'staged\nand not staged\n');
  put('loose.txt', 'untracked');
  const before = mine();
  const seen: string[][] = [];
  acts[1] = [
    (a) => a.doTask('1.txt', 'bad'),
    (a) => {
      seen.push(mine());
      return a.doTask('1.txt', 'good');
    },
  ];
  // This one changes the file you are working on.
  acts[2] = [(a) => a.doTask('mine.txt', 'theirs\n')];
  start('! grep -s bad 1.txt');
  await step(1, 'done');
  await step(2, 'blocked');
  expect([...seen, mine()]).toEqual([before, before]);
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

test('switching branches during a failing check still takes the merge out of the first one', async () => {
  acts[1] = [(a) => a.doTask('1.txt'), () => undefined];
  acts[2] = [() => undefined];
  start('touch ../running; while [ ! -f ../go ]; do sleep 0.05; done; false');
  await until(() => expect(existsSync(path.join(root, 'running'))).toBe(true));
  git('switch', '-q', '-c', 'other');
  writeFileSync(path.join(root, 'go'), '');
  await until(() => expect(told(1)).toHaveLength(2));
  expect(git('log', '--format=%s', 'main')).toBe('Start');
});

test('a restart during a check runs it again on the same merge, and ends the old one', async () => {
  acts[2] = [() => undefined, () => undefined];
  start('echo $$ >> ../pids; [ -f ../go ] || sleep 60');
  await until(() => expect(lines('pids')).toHaveLength(1));
  const head = git('rev-parse', 'HEAD');
  runner.close();
  writeFileSync(path.join(root, 'go'), '');
  runner = new BuildRunner(saved(), deps);
  runner.send({ kind: 'restart' });
  await step(1, 'done');
  expect(git('rev-parse', 'HEAD')).toBe(head);
  expect(lines('pids')).toHaveLength(2);
  await until(() => expect(alive(Number(lines('pids')[0]))).toBe(false));
});

test('a stop during a check takes the merge out, and unmerged work stays', async () => {
  acts[2] = [
    (a) => {
      a.commit('2.txt');
      a.works();
    },
  ];
  acts[3] = [() => undefined];
  start('echo $$ >> ../pids; sleep 60', 3);
  await until(() => expect(lines('pids')).toHaveLength(1));
  expect(existsSync(path.join(repo, '1.txt'))).toBe(true);
  runner.send({ kind: 'stop' });
  await until(() => expect(trees()).toEqual(['repo-demo-abcd-task-1', 'repo-demo-abcd-task-2']));
  expect(git('log', '--format=%s')).toBe('Start');
  expect(alive(Number(lines('pids')[0]))).toBe(false);
  await until(() => expect(branches()).toBe('mekk/demo-abcd-task-1\nmekk/demo-abcd-task-2'));
  // Once you merge one yourself, the next start of the host removes it.
  git('merge', '-q', 'mekk/demo-abcd-task-2');
  runner.close();
  runner = new BuildRunner(saved(), deps);
  runner.send({ kind: 'restart' });
  await until(() => expect(trees()).toEqual(['repo-demo-abcd-task-1']));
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

test('a stop that the host did not get to finish is finished after its restart', async () => {
  acts[2] = [() => undefined];
  start('echo $$ >> ../pids; sleep 60');
  await until(() => expect(lines('pids')).toHaveLength(1));
  runner.send({ kind: 'stop' });
  runner.close();
  expect(git('log', '--format=%s')).not.toBe('Start');
  runner = new BuildRunner(saved(), deps);
  runner.send({ kind: 'restart' });
  await until(() => expect(git('log', '--format=%s')).toBe('Start'));
  expect(trees()).toContain('repo-demo-abcd-task-1');
});

test('task_done is refused while the worktree has uncommitted files', async () => {
  let said = '';
  acts[1] = [
    async (a) => {
      a.commit('1.txt');
      a.write('forgotten.txt');
      said = (await a.done()) ?? '';
      a.commit('forgotten.txt');
      return a.finish();
    },
  ];
  start('true', 1, 2);
  await status('done');
  expect(said).toContain('not committed: forgotten.txt');
  expect(file('forgotten.txt')).toBe('forgotten.txt');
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

test('a failed final check becomes one task, and a commit that was checked is not checked twice', async () => {
  acts[2] = [
    async (a) => {
      await step(1, 'done');
      put('mine.txt', 'bad\n');
      git('commit', '-qam', 'Mine');
      await a.host.task?.done({ summary: 'Looked', noCommit: 'nothing to change' });
      a.ends();
    },
  ];
  acts[3] = [(a) => a.doTask('mine.txt', 'good\n')];
  start('echo x >> ../ran; ! grep bad mine.txt', 2, 2, { final: true });
  await status('done');
  // After task 1, the one that failed, and after the fix.
  expect(lines('ran')).toHaveLength(3);
  expect(runner.state.steps?.map((s) => [s.kind, s.out?.result])).toEqual([
    ['check', 'failed'],
    ['check', 'passed'],
    ['review', undefined],
    ['recap', undefined],
  ]);
  expect(file(SPEC)).toContain('- [x] Fix from the final check: `echo x >> ../ran; ! grep bad mine.txt` fails');
  const [review] = told(1003);
  expect(review).toContain('- Task 1, Part 1: ');
  expect(review).toContain('- Task 3, Fix from the final check');
});

test('a task for the spec that was written just before a restart is not written twice', async () => {
  acts[1] = [() => undefined];
  start('true', 1);
  const items = [{ id: 1, text: 'Fix it', files: ['a.ts'] }];
  expect(await addItems(saved(), items)).toEqual(await addItems(saved(), items));
  expect(file(SPEC).match(/- \[ \] Fix it\n {2}Files: `a.ts`/g)).toHaveLength(1);
});
