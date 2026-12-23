import { afterAll, describe, expect, test, vi } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BackgroundShell, ChatEvent, ChatRun } from '../../../../../shared/protocol.js';
import { BuildLoop } from './build.js';
import type { AgentSession } from '../../session.js';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// A build in a real repo whose agent is the test: `turn` ends the running turn with a reply.
async function build(tasks: string[], head = '') {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'build-proof-'));
  dirs.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
    }).trim();
  const spec = path.join(dir, 'x.md');
  writeFileSync(spec, `# X\n${head}\n\n## Tasks\n${tasks.join('\n')}\n`);
  writeFileSync(path.join(dir, '.gitignore'), 'x.md\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'Start');
  const run = { id: 'r', kind: 'build', state: 'running', why: '', phase: 'task', spec: 'x.md' } as unknown as ChatRun;
  const enqueue = vi.fn();
  const session: { sessionId: string; running: boolean; shells?: BackgroundShell[] } = {
    sessionId: 's0',
    running: false,
  };
  const events: ChatEvent[] = [];
  const s = {
    id: 'c',
    cwd: dir,
    usage: { reset: null },
    state: { session, events },
    enqueue,
    pushEvent: () => undefined,
    waiting: { follow: () => undefined },
    runs: {
      buildFor: () => (run.state === 'done' ? undefined : run),
      update: (_: string, p: Partial<ChatRun>) => Object.assign(run, p),
      end: (_: string, why: string) => Object.assign(run, { state: 'done', why }),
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
  // What the chat records of a command the agent ran, and of what it wrote.
  const ran = (command: string, isError: boolean, text = '') => {
    const use = `u${events.length}`;
    const at = Date.now();
    events.push({ id: use, kind: 'tool_use', name: 'Bash', input: { command }, summary: '', at });
    events.push({ id: `${use}r`, kind: 'tool_result', toolUseId: use, text, isError, at });
    return use;
  };
  const says = (text: string) =>
    events.push({ id: `a${events.length}`, kind: 'assistant', text, streaming: false, at: Date.now() });
  return { dir, git, run, sent, turn, tick, commit, loop, session, ran, says };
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
    const b = await build(['- [ ] One'], 'Final check: skip');
    await b.turn();
    const hash = b.commit('Add one');
    b.tick('One');
    writeFileSync(path.join(b.dir, 'left.txt'), 'x');
    b.run.unanswered = [{ what: 'Fetch a page from example.com', task: 'One', at: 0 }];
    const recap = await b.turn();
    expect(recap).toContain(`- One · \`${hash}\``);
    expect(recap).toContain('- Fetch a page from example.com (during: One)');
    expect(recap).toContain('- `left.txt`');
    expect(recap).toContain('Not checked, the spec skips it');
  });
});

describe('the final check', () => {
  const COMMAND = 'bun run check';
  // One task done, so the next turn is the check.
  async function checking(more: Partial<ChatRun> = {}) {
    const b = await build(['- [ ] One'], `Final check: \`${COMMAND}\``);
    Object.assign(b.run, { startedAt: Date.now() }, more);
    const base = b.git('rev-parse', 'HEAD');
    await b.turn();
    b.commit('Add one');
    b.tick('One');
    const brief = await b.turn();
    expect(brief).toContain('This is the final check and review; change no code');
    expect(brief).toContain(`git diff ${base}..HEAD`);
    expect(b.run).toMatchObject({ phase: 'check', why: 'Final check and review' });
    return b;
  }
  const spec = (b: { dir: string }) => readFileSync(path.join(b.dir, 'x.md'), 'utf8');

  test('passed: the recap follows and the run ends with the line of the push', async () => {
    const b = await checking();
    b.ran(COMMAND, false);
    expect(await b.turn()).toContain('**1 of 1 done, checks passed**');
    await b.turn();
    expect(b.run).toMatchObject({ state: 'done', why: '1 of 1 done, checks passed' });
  });

  test('failed: the task is added once, the command runs again, and what remains goes in the recap', async () => {
    const b = await checking();
    b.ran(COMMAND, true);
    b.says('Finding (serious): a.ts:1 loses text\nFinding (minor): b.ts:2 is slow');
    expect(await b.turn()).toContain('task 2 of 3');
    expect(spec(b)).toContain(`- [x] One\n- [ ] Fix from the final check: \`${COMMAND}\` fails\n- [ ] Fix from the`);
    b.commit('Fix both');
    b.tick('Fix from the final check: `');
    b.tick('Fix from the final check: a');
    const again = await b.turn();
    expect(again).toContain('the tasks since the final check are done');
    expect(again).not.toContain('Review the whole');
    b.ran(COMMAND, true);
    b.says('Finding (serious): c.ts:3 is new');
    const recap = await b.turn();
    expect(recap).toContain('**3 of 3 done, checks failed**');
    expect(recap).toContain('- Minor: b.ts:2 is slow');
    expect(recap).not.toContain('Serious: a.ts:1');
    expect(spec(b).match(/^- \[/gm)).toHaveLength(3);
  });

  test('a command that never ran, or ran with its exit code hidden, is not checked, whatever the agent says', async () => {
    const b = await checking();
    b.ran(`${COMMAND} | tail -5`, false);
    b.says('All checks passed.');
    const recap = await b.turn('All checks passed.');
    expect(recap).toContain('**1 of 1 done, not checked**');
    expect(recap).toContain('did not run to its end');
  });

  test('waits for a command in the background and reads how it ended', async () => {
    const b = await checking();
    const id = b.ran(COMMAND, false, 'Command running in background with ID: b1');
    b.says('Finding (minor): b.ts:2 is slow');
    b.session.shells = [{ toolUseId: id, label: '', startedAt: 1 }];
    const sent = b.sent().length;
    await b.turn();
    expect(b.sent()).toHaveLength(sent);
    expect(b.run.phase).toBe('check');
    b.session.shells = [{ toolUseId: id, label: '', startedAt: 1, endedAt: 2, exitCode: 0 }];
    const recap = await b.turn();
    expect(recap).toContain('checks passed');
    expect(recap).toContain('- Minor: b.ts:2 is slow');
  });

  test('past the stop time a finding makes no task', async () => {
    const b = await checking();
    b.run.until = Date.now() - 1;
    b.ran(COMMAND, false);
    b.says('Finding (serious): a.ts:1 loses text');
    expect(await b.turn()).toContain('- Serious: a.ts:1 loses text');
    expect(spec(b)).not.toContain('Fix from');
  });

  test('a check turn that lost its connection waits and goes again', async () => {
    const b = await checking();
    await b.loop.record('failed', true, false, 'connection failed');
    expect(b.run).toMatchObject({ state: 'paused', phase: 'check', retries: 1 });
    expect(b.run.check).toBeUndefined();
    b.loop.control('stop');
  });
});
