import { afterAll, describe, expect, test, vi } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatRun } from '../../../../shared/protocol.js';
import { BuildLoop } from './build.js';
import type { AgentSession } from '../session.js';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// A build in a real repo whose agent is the test: `turn` ends the running turn with a reply.
async function build(tasks: string[]) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'build-proof-'));
  dirs.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
    }).trim();
  const spec = path.join(dir, 'x.md');
  writeFileSync(spec, `# X\n\n## Tasks\n${tasks.join('\n')}\n`);
  writeFileSync(path.join(dir, '.gitignore'), 'x.md\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'Start');
  const run = { id: 'r', kind: 'build', state: 'running', why: '', phase: 'task', spec: 'x.md' } as unknown as ChatRun;
  const enqueue = vi.fn();
  const session = { sessionId: 's0', running: false };
  const s = {
    id: 'c',
    cwd: dir,
    usage: { reset: null },
    state: { session },
    enqueue,
    pushEvent: () => undefined,
    waiting: { follow: () => undefined },
    runs: {
      buildFor: () => (run.state === 'done' ? undefined : run),
      update: (_: string, p: Partial<ChatRun>) => Object.assign(run, p),
      end: () => Object.assign(run, { state: 'done' }),
    },
  };
  const loop = new BuildLoop(s as unknown as AgentSession);
  let id = 0;
  const sent = () => enqueue.mock.calls.map((c) => c[0] as string);
  const turn = async (reply = '') => {
    await loop.record('done', false, false, undefined, reply);
    await new Promise((r) => setImmediate(r));
    if (sent().at(-1) !== '/clear') return sent().at(-1) as string;
    session.sessionId = `s${++id}`;
    await loop.record('progress', false);
    await new Promise((r) => setImmediate(r));
    return sent().at(-1) as string;
  };
  const tick = (text: string, to = 'x') =>
    writeFileSync(spec, readFileSync(spec, 'utf8').replace(new RegExp(`\\[.\\] ${text}`), `[${to}] ${text}`));
  const commit = (subject: string) => {
    writeFileSync(path.join(dir, `${subject}.txt`), subject);
    git('add', '.');
    git('commit', '-qm', subject);
    return git('rev-parse', '--short', 'HEAD');
  };
  return { dir, git, run, sent, turn, tick, commit };
}

describe('commits of a ticked task', () => {
  test('a tick with commits keeps them and the run goes on', async () => {
    const b = await build(['- [x] Old', '- [ ] One', '- [ ] Two']);
    expect(await b.turn()).toContain('task 2 of 3');
    const [a, c] = [b.commit('Add one'), b.commit('Test one')];
    b.tick('One');
    expect(await b.turn('Done.')).toContain('task 3 of 3');
    expect(b.run.proofs).toEqual([
      {
        task: 'One',
        commits: [
          { hash: a, subject: 'Add one' },
          { hash: c, subject: 'Test one' },
        ],
      },
    ]);
  });

  test('a tick without a commit is asked about once, and the reason is kept', async () => {
    const b = await build(['- [ ] Measure', '- [ ] Two']);
    await b.turn();
    b.tick('Measure');
    expect(await b.turn('Measured it.')).toContain('you ticked task 1 ("Measure"), but there is no new commit');
    expect(await b.turn('Task 1: it only measures.\nROUND: done Measured it.')).toContain('task 2 of 2');
    expect(b.run.proofs).toEqual([{ task: 'Measure', commits: [], why: 'it only measures.' }]);
    expect(b.sent().filter((t) => t.includes('no new commit'))).toHaveLength(1);
  });

  test('an answer that says nothing useful does not ask again', async () => {
    const b = await build(['- [ ] Measure', '- [ ] Two']);
    await b.turn();
    b.tick('Measure');
    await b.turn();
    expect(await b.turn('')).toContain('task 2 of 2');
    expect(b.run.proofs).toEqual([{ task: 'Measure', commits: [], why: 'No reason given' }]);
  });

  test('a tick removed after the question sends the task again', async () => {
    const b = await build(['- [ ] One', '- [ ] Two']);
    await b.turn();
    b.tick('One');
    await b.turn();
    b.tick('One', ' ');
    expect(await b.turn('It was not done.')).toContain('task 1 of 2');
    expect(b.run.proofs).toEqual([]);
  });

  test("a helper's cherry-picked commit belongs to the task the reply names", async () => {
    const b = await build(['- [ ] One', '- [ ] Two', '- [ ] Three']);
    await b.turn();
    b.git('checkout', '-qb', 'helper');
    b.commit('Helper work');
    b.git('checkout', '-q', 'main');
    const own = b.commit('Own work');
    b.git('cherry-pick', 'helper');
    const picked = b.git('rev-parse', '--short', 'HEAD');
    b.tick('One');
    b.tick('Two');
    expect(await b.turn(`Both done.\n- Task 2: ${picked}\nROUND: done Both.`)).toContain('task 3 of 3');
    expect(b.run.proofs).toEqual([
      { task: 'One', commits: [{ hash: own, subject: 'Own work' }] },
      { task: 'Two', commits: [{ hash: picked, subject: 'Helper work' }] },
    ]);
  });

  test('the recap lists commits, refused requests and uncommitted files', async () => {
    const b = await build(['- [ ] One']);
    await b.turn();
    const hash = b.commit('Add one');
    b.tick('One');
    writeFileSync(path.join(b.dir, 'left.txt'), 'x');
    b.run.unanswered = [{ what: 'Fetch a page from example.com', task: 'One', at: 0 }];
    const recap = await b.turn();
    expect(recap).toContain(`- One: ${hash}`);
    expect(recap).toContain('- Fetch a page from example.com (during: One)');
    expect(recap).toContain('- left.txt');
  });
});
