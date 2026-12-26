import { afterEach, describe, expect, test, vi } from 'bun:test';
import type { ChatRun } from '../../../../../shared/protocol.js';
import { BuildLoop } from './build.js';
import type { AgentSession } from '../../session.js';
import { claudeSession } from '../../../agent/claude/testSession.js';

const T0 = new Date('2026-11-28T02:00:00').getTime();
const RESET = T0 + 30 * 60_000;

function fake(reset: number | null) {
  const run = { id: 'r', kind: 'build', state: 'running', why: '', nextAt: null, phase: 'task' } as unknown as ChatRun;
  const s = {
    id: 'c',
    cwd: '/tmp',
    usage: { reset },
    state: { session: { sessionId: 's', running: false }, events: [] as unknown[] },
    runs: {
      buildFor: () => (run.state === 'done' ? undefined : run),
      update: (_: string, p: Partial<ChatRun>) => Object.assign(run, p),
      end: () => undefined,
      list: () => [run],
    },
  };
  return { loop: new BuildLoop(s as unknown as AgentSession), run, s };
}

afterEach(() => vi.useRealTimers());

// A brief goes out after a git call, which takes longer on a busy Mac.
async function calls(fn: ReturnType<typeof vi.fn>, n: number) {
  for (let i = 0; i < 400 && fn.mock.calls.length < n; i++) await new Promise((r) => setTimeout(r, 5));
}

test('a failed spec turn with no spec waits for you', async () => {
  const { loop, run } = fake(null);
  Object.assign(run, { phase: 'spec', startedAt: Date.now() + 60_000 });
  await loop.record('progress', true);
  expect(run.state).toBe('paused');
  expect(run.why).toBe('The last turn failed');
});

describe('build at the 5-hour limit', () => {
  test('pauses until a minute after the reset, then resumes', async () => {
    vi.useFakeTimers({ now: T0 });
    const { loop, run, s } = fake(RESET);
    await loop.record('done', true);
    expect(run.state).toBe('paused');
    expect(run.why).toBe('Waiting for the 5-hour reset at 02:30');
    expect(run.nextAt).toBe(RESET + 60_000);
    s.usage.reset = null;
    vi.advanceTimersByTime(30 * 60_000);
    expect(run.state).toBe('paused');
    vi.advanceTimersByTime(60_000);
    expect(run.state).toBe('running');
    expect(run.nextAt).toBeNull();
  });

  test('pauses between tasks at 95% of the window', async () => {
    vi.useFakeTimers({ now: T0 });
    const { loop, run, s } = fake(null);
    Object.assign(s.state.session, { usage: { fiveHour: { pct: 95, resetsAt: RESET } } });
    await loop.record('done', false);
    expect(run.state).toBe('paused');
    expect(run.nextAt).toBe(RESET + 60_000);
  });

  test('a run paused by you is not resumed', () => {
    vi.useFakeTimers({ now: T0 });
    const { loop, run } = fake(null);
    Object.assign(run, { state: 'paused', why: 'Paused by you', nextAt: RESET });
    loop.kick();
    vi.advanceTimersByTime(60 * 60_000);
    expect(run.state).toBe('paused');
  });

  test('a stalled step is stopped and retried once, then waits for you', async () => {
    vi.useFakeTimers({ now: T0 });
    const { loop, run, s } = fake(null);
    const interrupt = vi.fn(async (): Promise<void> => undefined);
    const enqueue = vi.fn();
    Object.assign(s, { interrupt, enqueue, pushEvent: () => undefined, waiting: { follow: () => undefined } });
    s.state.session.running = true;
    loop.stalled();
    expect(interrupt).toHaveBeenCalledTimes(1);
    await loop.record('failed', true);
    vi.advanceTimersByTime(1);
    await new Promise((r) => setImmediate(r));
    expect(run.state).toBe('running');
    expect(enqueue.mock.calls[0][0]).toContain('no activity for 8 minutes');
    loop.stalled();
    await loop.record('failed', true);
    expect(run).toMatchObject({ state: 'paused', why: 'Needs you: the task stalled twice' });
  });
});

describe('a task that failed for a passing reason', () => {
  const MIN = 60_000;
  // `runs.update` drops nothing, so the saved run after a restart is the same object.
  async function failing(more: Partial<ChatRun> = {}) {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const dir = await mkdtemp('/tmp/build-retry-');
    await writeFile(`${dir}/x.md`, '# X\n\n## Tasks\n- [ ] 1. One\n');
    vi.useFakeTimers({ now: T0 });
    const f = fake(null);
    const enqueue = vi.fn();
    const follow = vi.fn();
    Object.assign(f.s, { cwd: dir, enqueue, pushEvent: () => undefined, waiting: { follow, hold: () => undefined } });
    Object.assign(f.run, { spec: 'x.md', auto: true, sent: { task: '1. One', times: 1 }, ...more });
    const settle = async () => {
      // The clock is stopped, so real time for the spec's file reads is given by blocking.
      for (let i = 0; i < 40; i++) {
        Bun.sleepSync(1);
        vi.advanceTimersByTime(0);
        await new Promise((r) => setImmediate(r));
      }
    };
    let id = 0;
    // The wait is over: the /clear runs, then the brief goes out.
    const cleared = async (loop = f.loop) => {
      await settle();
      expect(enqueue.mock.calls.at(-1)?.[0]).toBe('/clear');
      f.s.state.session.sessionId = `s-${++id}`;
      await loop.record('progress', false);
      await settle();
      return enqueue.mock.calls.at(-1)?.[0] as string;
    };
    const fail = (loop = f.loop) => loop.record('failed', true, false, 'connection failed');
    return { ...f, enqueue, follow, fail, cleared, settle };
  }

  test('waits a minute, then goes again and is told so', async () => {
    const { run, fail, cleared, enqueue, follow, loop } = await failing();
    await fail();
    expect(run).toMatchObject({ state: 'paused', why: 'Retrying at 02:01, connection failed', nextAt: T0 + MIN });
    vi.advanceTimersByTime(MIN - 1);
    expect(enqueue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(follow).not.toHaveBeenCalled();
    const brief = await cleared();
    expect(brief).toContain('Build run, task 1 of 1. The last try at this task ended in an error.');
    expect(follow).toHaveBeenCalledTimes(1);
    expect(run).toMatchObject({ state: 'running', nextAt: null, sent: { times: 1 } });
    await loop.record('progress', false);
    expect(run.retries).toBe(0);
  });

  test('waits 1, 5 and 15 minutes, and the fourth failure waits for you', async () => {
    const { run, fail, cleared } = await failing();
    for (const minutes of [1, 5, 15]) {
      const now = Date.now();
      await fail();
      expect(run.nextAt).toBe(now + minutes * MIN);
      vi.advanceTimersByTime(minutes * MIN);
      await cleared();
    }
    await fail();
    expect(run).toMatchObject({ state: 'paused', why: 'The last turn failed' });
  });

  test('a lost sign-in waits for you at once', async () => {
    const { run, loop, settle } = await failing();
    await loop.record('failed', true);
    await settle();
    expect(run).toMatchObject({ state: 'paused', why: 'The last turn failed', nextAt: null });
  });

  test('a restart during the wait keeps its time and its count', async () => {
    const { run, s, fail, cleared, enqueue } = await failing({ retries: 1 });
    await fail();
    const next = new BuildLoop(s as unknown as AgentSession);
    // The old loop is gone with its process, so only the new one may send.
    vi.clearAllTimers();
    next.kick();
    vi.advanceTimersByTime(5 * MIN - 1);
    expect(enqueue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(await cleared(next)).toContain('ended in an error');
    expect(run.retries).toBe(2);
  });

  test('Pause during the wait stops the retry', async () => {
    const { run, loop, fail, enqueue, settle } = await failing();
    await fail();
    loop.control('pause');
    vi.advanceTimersByTime(60 * MIN);
    await settle();
    expect(run).toMatchObject({ state: 'paused', why: 'Paused by you' });
    expect(enqueue).not.toHaveBeenCalled();
  });

  test('a restart in the middle of a task says so in the next brief', async () => {
    const { loop, cleared } = await failing();
    loop.kick();
    expect(await cleared()).toContain('Mekk restarted before this task was done.');
  });

  test('a first try is not called a retry', async () => {
    const { loop, cleared } = await failing({ sent: undefined });
    loop.kick();
    const brief = await cleared();
    expect(brief).toContain('Build run, task 1 of 1. Read /');
    // The file the brief names holds this task's part of the spec.
    const file = /Read (\S+\.tasks\/1\.md)/.exec(brief)?.[1] ?? '';
    expect(await Bun.file(file).text()).toContain('# Task 1 of 1');
  });

  test('a process exit is not called a stall', async () => {
    const { loop, enqueue, settle } = await failing();
    loop.exited();
    await settle();
    expect(enqueue.mock.calls[0][0]).toContain('The agent process ended');
    expect(enqueue.mock.calls[0][0]).not.toContain('8 minutes');
  });
});

test('a turn that ends before the clear ran does not send the task again', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp('/tmp/build-clear-');
  await writeFile(`${dir}/x.md`, '# X\n\n## Tasks\n- [ ] 1. One\n- [ ] 2. Two\n');
  const { loop, run, s } = fake(null);
  const enqueue = vi.fn();
  Object.assign(s, { cwd: dir, enqueue, pushEvent: () => undefined });
  Object.assign(run, { spec: 'x.md', auto: false });
  const tick = () => new Promise((r) => setImmediate(r));
  await loop.record('done', false);
  expect(run.clearing).toBe(true);
  expect(enqueue.mock.calls.map((c) => c[0])).toEqual(['/clear']);
  // A helper reports back in the old session before the clear runs.
  await loop.record('progress', false);
  await tick();
  expect(run.clearing).toBe(true);
  expect(enqueue).toHaveBeenCalledTimes(1);
  s.state.session.sessionId = 's2';
  await loop.record('progress', false);
  await tick();
  expect(run.clearing).toBe(false);
  expect(enqueue.mock.calls[1][0]).toContain('Build run, task 1 of 2');
  await loop.record('question', false);
  await tick();
  expect(run.state).toBe('paused');
  expect(enqueue).toHaveBeenCalledTimes(2);
});

test('a pending restart holds the next task and the clear, and release starts them', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp('/tmp/build-hold-');
  await writeFile(`${dir}/x.md`, '# X\n\n## Tasks\n- [x] 1. One\n- [ ] 2. Two\n');
  const { loop, run, s } = fake(null);
  const enqueue = vi.fn();
  Object.assign(s, { cwd: dir, enqueue, pushEvent: () => undefined });
  Object.assign(s.runs, { holdSteps: true });
  Object.assign(run, { spec: 'x.md', auto: false });
  const tick = () => new Promise((r) => setImmediate(r));
  await loop.record('done', false);
  expect(enqueue).not.toHaveBeenCalled();
  expect(run).toMatchObject({ state: 'running' });
  Object.assign(s.runs, { holdSteps: false });
  loop.release();
  await new Promise((r) => setTimeout(r, 20));
  expect(enqueue.mock.calls.map((c) => c[0])).toEqual(['/clear']);
  // The clear ends while another restart is pending: the brief waits too.
  Object.assign(s.runs, { holdSteps: true });
  s.state.session.sessionId = 's2';
  await loop.record('progress', false);
  await tick();
  expect(enqueue).toHaveBeenCalledTimes(1);
  Object.assign(s.runs, { holdSteps: false });
  loop.release();
  await calls(enqueue, 2);
  expect(enqueue.mock.calls[1][0]).toContain('Build run, task 2 of 2');
  loop.release();
  await tick();
  expect(enqueue).toHaveBeenCalledTimes(2);
});

test('a task ticked during a turn counts at once, and nothing counts before the tasks start', async () => {
  const { mkdtemp, utimes, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp('/tmp/build-count-');
  await writeFile(`${dir}/x.md`, '# X\n\n## Tasks\n- [x] 1. One\n- [ ] 2. Two\n');
  const { loop, run, s } = fake(null);
  Object.assign(s, { cwd: dir });
  s.state.session.running = true;
  Object.assign(run, { spec: 'x.md', state: 'paused', phase: 'design' });
  await loop.specChanged();
  expect(run.specAt).toBeGreaterThan(0);
  expect(run.progress).toBeUndefined();
  Object.assign(run, { state: 'running', phase: 'task', progress: '0 of 2', task: '1. One' });
  await utimes(`${dir}/x.md`, 1, 1);
  await loop.specChanged();
  expect(run).toMatchObject({ progress: '1 of 2', task: '2. Two' });
});

test('a slow older read of the tasks does not overwrite a newer count', async () => {
  const { mkdtemp, rename, rm, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp('/tmp/build-count-');
  const file = `${dir}/x.md`;
  // Reading a pipe waits until something is written to it.
  Bun.spawnSync(['mkfifo', file]);
  const { loop, run, s } = fake(null);
  Object.assign(s, { cwd: dir });
  Object.assign(run, { spec: 'x.md', specAt: 1, progress: '0 of 2' });
  const older = loop.specChanged();
  await new Promise((r) => setTimeout(r, 50));
  await rename(file, `${dir}/old`);
  await writeFile(file, '- [x] 1. One\n- [x] 2. Two\n');
  await loop.specChanged();
  await writeFile(`${dir}/old`, '- [x] 1. One\n- [ ] 2. Two\n');
  await older;
  expect(run.progress).toBe('2 of 2');
  await rm(dir, { recursive: true });
});

test('a task sent 3 times with its box unticked pauses the run', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp('/tmp/build-repeat-');
  await writeFile(`${dir}/x.md`, '# X\n\n## Tasks\n- [ ] 1. One\n');
  const { loop, run, s } = fake(null);
  const enqueue = vi.fn();
  Object.assign(s, { cwd: dir, enqueue, pushEvent: () => undefined });
  Object.assign(run, { spec: 'x.md', auto: false });
  const tick = () => new Promise((r) => setImmediate(r));
  let id = 0;
  const round = async () => {
    await loop.record('progress', false);
    s.state.session.sessionId = `s${++id}`;
    await loop.record('progress', false);
    await tick();
  };
  for (let i = 0; i < 3; i++) await round();
  expect(run.state).toBe('running');
  expect(enqueue.mock.calls.filter((c) => c[0].includes('Build run, task 1 of 1'))).toHaveLength(3);
  await round();
  expect(run.state).toBe('paused');
  expect(run.why).toBe('Needs you: a task was sent 3 times and is not done');
  expect(enqueue.mock.calls.filter((c) => c[0].includes('Build run, task 1 of 1'))).toHaveLength(3);
  // Resume starts the count again. Its clear goes out once the spec is read.
  const before = enqueue.mock.calls.length;
  loop.control('resume');
  await calls(enqueue, before + 1);
  s.state.session.sessionId = 'again';
  await loop.record('progress', false);
  await tick();
  expect(enqueue.mock.calls.filter((c) => c[0].includes('Build run, task 1 of 1'))).toHaveLength(4);
});

test('an unattended run sets a task sent 3 times aside and goes on', async () => {
  const { mkdtemp, readFile, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp('/tmp/build-skip-');
  await writeFile(`${dir}/x.md`, '# X\n\n## Tasks\n- [ ] 1. One\n- [ ] 2. Two\n');
  const { loop, run, s } = fake(null);
  const enqueue = vi.fn();
  Object.assign(s, { cwd: dir, enqueue, pushEvent: () => undefined });
  Object.assign(run, { spec: 'x.md', auto: true });
  const tick = () => new Promise((r) => setImmediate(r));
  let id = 0;
  const round = async () => {
    await loop.record('progress', false);
    s.state.session.sessionId = `s${++id}`;
    await loop.record('progress', false);
    await tick();
  };
  for (let i = 0; i < 4; i++) await round();
  await new Promise((r) => setTimeout(r, 20));
  expect(run.state).toBe('running');
  expect(await readFile(`${dir}/x.md`, 'utf8')).toContain(
    '- [~] 1. One (skipped: sent 3 times, not done)\n- [ ] 2. Two',
  );
});

test('a task set aside as [~] does not count as a resend of the next one', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp('/tmp/build-partial-');
  const lines = ['- [ ] 1. One', '- [ ] 2. Two', '- [ ] 3. Three', '- [ ] 4. Four', '- [ ] 5. Five'];
  const write = () => writeFile(`${dir}/x.md`, `# X\n\n## Tasks\n${lines.join('\n')}\n`);
  await write();
  const { loop, run, s } = fake(null);
  Object.assign(s, { cwd: dir, enqueue: vi.fn(), pushEvent: () => undefined });
  Object.assign(run, { spec: 'x.md', auto: false });
  const tick = () => new Promise((r) => setImmediate(r));
  for (let i = 0; i < 4; i++) {
    await loop.record('progress', false);
    s.state.session.sessionId = `s${i}`;
    await loop.record('progress', false);
    await tick();
    lines[i] = lines[i].replace('[ ]', '[~]');
    await write();
  }
  expect(run.state).toBe('running');
});

test('a steered task turn sends the same task again after the steered turn, without a clear or a pause', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp('/tmp/build-interrupt-');
  await writeFile(`${dir}/x.md`, '# X\n\n## Tasks\n- [ ] 1. One\n- [ ] 2. Two\n');
  const { loop, run, s } = fake(null);
  const enqueue = vi.fn();
  Object.assign(s, { cwd: dir, enqueue, pushEvent: () => undefined });
  Object.assign(run, { spec: 'x.md', auto: false });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  // A stop that was not yours, with nothing waiting: the task goes again at once.
  await loop.record('progress', false, true);
  await calls(enqueue, 1);
  expect(enqueue).toHaveBeenCalledTimes(1);
  expect(enqueue.mock.calls[0][0]).toContain('Build run, task 1 of 2');
  // A steer: its message has the next turn, and the task follows that turn.
  enqueue.mockClear();
  s.state.session.running = true;
  await loop.record('progress', false, true);
  await settle();
  expect(enqueue).not.toHaveBeenCalled();
  s.state.session.running = false;
  await loop.record('progress', false);
  await calls(enqueue, 1);
  expect(enqueue).toHaveBeenCalledTimes(1);
  expect(enqueue.mock.calls[0][0]).toContain('Build run, task 1 of 2');
  expect(run).toMatchObject({ state: 'running' });
  expect(run.clearing).toBeFalsy();
  // Sent again more often than a repeat allows, it still does not pause as repeated.
  for (let i = 0; i < 4; i++) {
    await loop.record('progress', false, true);
    await calls(enqueue, i + 2);
  }
  expect(run.state).toBe('running');
});

test('a build stopped with its Stop control does not send the task again', async () => {
  const { loop, run, s } = fake(null);
  const enqueue = vi.fn();
  Object.assign(s, { enqueue, pushEvent: () => undefined, interrupt: async () => undefined });
  Object.assign(run, { spec: 'x.md' });
  Object.assign(s.runs, { end: () => Object.assign(run, { state: 'done' }) });
  loop.control('stop');
  await loop.record('progress', false, true);
  await new Promise((r) => setTimeout(r, 20));
  expect(enqueue).not.toHaveBeenCalled();
});

describe('Stop pauses the build', () => {
  async function building(more: Partial<ChatRun> = {}) {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const dir = await mkdtemp('/tmp/build-stop-');
    await writeFile(`${dir}/x.md`, '# X\n\nFinal check: skip\n\n## Tasks\n- [ ] 1. One\n- [ ] 2. Two\n');
    const f = fake(null);
    const enqueue = vi.fn();
    const follow = vi.fn();
    const hold = vi.fn();
    const end = vi.fn();
    Object.assign(f.s, { cwd: dir, enqueue, pushEvent: () => undefined, waiting: { follow, hold } });
    Object.assign(f.s.runs, { end });
    Object.assign(f.run, { spec: 'x.md', auto: false, sent: { task: '1. One', times: 1 }, startedAt: T0, ...more });
    f.s.state.session.running = true;
    const settle = () => new Promise((r) => setTimeout(r, 30));
    // The turn ends: its result is recorded, then the session is idle.
    const ended = async (interrupted: boolean, loop = f.loop) => {
      const done = loop.record('progress', false, interrupted);
      f.s.state.session.running = false;
      await done;
      await settle();
    };
    const sent = () => enqueue.mock.calls.map((c) => c[0] as string);
    return { ...f, dir, sent, enqueue, follow, end, ended, settle };
  }
  const PAUSED = { state: 'paused', why: 'Paused by you' } as const;

  test('at once, and Resume sends the task again in a fresh context', async () => {
    const { loop, run, s, sent, ended, enqueue, follow } = await building();
    loop.pause();
    expect(run).toMatchObject(PAUSED);
    await ended(true);
    expect(run).toMatchObject(PAUSED);
    expect(sent()).toEqual([]);
    loop.control('resume');
    await calls(enqueue, 1);
    expect(sent()).toEqual(['/clear']);
    expect(follow).not.toHaveBeenCalled();
    s.state.session.sessionId = 's2';
    await ended(false);
    await calls(enqueue, 2);
    expect(sent()[1]).toContain('Build run, task 1 of 2. The user stopped the last try at this task.');
    expect(follow).toHaveBeenCalledTimes(1);
  });

  test('a message to a build you paused gets its answer and nothing goes on', async () => {
    const { loop, run, s, sent, ended } = await building();
    loop.pause();
    await ended(true);
    s.state.session.running = true;
    await ended(false);
    expect(run).toMatchObject(PAUSED);
    expect(sent()).toEqual([]);
  });

  test('Resume while the stop is still under way goes on once the turn has ended', async () => {
    const { loop, run, sent, ended, enqueue } = await building();
    loop.pause();
    loop.control('resume');
    expect(run.state).toBe('running');
    expect(sent()).toEqual([]);
    await ended(true);
    await calls(enqueue, 1);
    expect(sent()).toEqual(['/clear']);
  });

  test('during the clear before a task sends no brief', async () => {
    const { loop, run, s, sent, ended } = await building({ clearing: true });
    loop.pause();
    s.state.session.sessionId = 's2';
    await ended(false);
    expect(run).toMatchObject({ ...PAUSED, clearing: false });
    expect(sent()).toEqual([]);
  });

  test('between two tasks sends nothing more', async () => {
    const { loop, run, s, sent, settle } = await building();
    s.state.session.running = false;
    const next = loop.record('done', false);
    loop.pause();
    await next;
    await settle();
    expect(run).toMatchObject(PAUSED);
    expect(sent()).toEqual([]);
  });

  test('in the final check saves no result, and Resume runs the check again', async () => {
    const { loop, run, dir, sent, ended, enqueue } = await building({ phase: 'check' });
    const { writeFile } = await import('node:fs/promises');
    await writeFile(`${dir}/x.md`, '# X\n\n## Tasks\n- [x] 1. One\n');
    loop.pause();
    await ended(true);
    expect(run).toMatchObject({ ...PAUSED, phase: 'check' });
    expect(run.check).toBeUndefined();
    loop.control('resume');
    await calls(enqueue, 1);
    expect(sent()).toEqual(['/clear']);
    expect(run).toMatchObject({ state: 'running', phase: 'check' });
  });

  test('in the recap keeps the run open, and Resume writes the recap again', async () => {
    const { loop, run, dir, sent, ended, enqueue, end } = await building({ phase: 'recap' });
    const { writeFile } = await import('node:fs/promises');
    await writeFile(`${dir}/x.md`, '# X\n\nFinal check: skip\n\n## Tasks\n- [x] 1. One\n');
    loop.pause();
    await ended(true);
    expect(end).not.toHaveBeenCalled();
    expect(run).toMatchObject(PAUSED);
    loop.control('resume');
    await calls(enqueue, 1);
    expect(run.phase).toBe('recap');
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).not.toBe('/clear');
  });

  test('while the spec is written keeps the run, and Resume asks for the spec again', async () => {
    const { loop, run, sent, ended, enqueue, end } = await building({
      phase: 'spec',
      spec: undefined,
      sent: undefined,
      what: 'Add a dark theme',
      startedAt: Date.now() + 60_000,
    });
    loop.pause();
    await ended(true);
    expect(end).not.toHaveBeenCalled();
    expect(run).toMatchObject({ ...PAUSED, phase: 'spec' });
    loop.control('resume');
    await calls(enqueue, 1);
    expect(sent()[0]).toContain('Add a dark theme');
    expect(run).toMatchObject({ state: 'running', phase: 'spec' });
  });

  test('a build waiting for a retry or a reset stays paused past its time', async () => {
    for (const why of ['Retrying at 02:01, connection failed', 'Waiting for the 5-hour reset at 02:30']) {
      const { loop, run, s, sent } = await building();
      vi.useFakeTimers({ now: T0 });
      s.state.session.running = false;
      Object.assign(run, { state: 'paused', why, nextAt: T0 + 60_000 });
      loop.kick();
      loop.pause();
      expect(run).toMatchObject({ ...PAUSED, nextAt: null });
      vi.advanceTimersByTime(3_600_000);
      expect(run).toMatchObject(PAUSED);
      expect(sent()).toEqual([]);
      vi.useRealTimers();
    }
  });

  test('a restart leaves it paused until Resume', async () => {
    const { loop, run, s, sent, ended, settle, enqueue } = await building();
    loop.pause();
    await ended(true);
    const next = new BuildLoop(s as unknown as AgentSession);
    next.kick();
    await settle();
    expect(run).toMatchObject(PAUSED);
    expect(sent()).toEqual([]);
    next.control('resume');
    await calls(enqueue, 1);
    expect(sent()).toEqual(['/clear']);
  });

  test('a spec that waits for Build all keeps waiting for it', async () => {
    const { loop, run } = await building({ state: 'paused', why: 'Approve the spec: Build all', phase: 'spec' });
    loop.pause();
    expect(run.why).toBe('Approve the spec: Build all');
  });

  test('Build all does not start while a comment on the spec is not sent', async () => {
    const waiting = { state: 'paused', why: 'Approve the spec: Build all', phase: 'spec' } as const;
    const comments = [{ about: 'It lists all shops.', text: 'Only the open ones' }];
    const { loop, run, s, settle, sent } = await building({ ...waiting, comments });
    s.state.session.running = false;
    const waits = 'Build all waits until your comment is sent or removed';
    expect(() => loop.control('resume')).toThrow(waits);
    // The approve_build tool of the chat that started it.
    expect(loop.designActs.approve()).toBe(waits);
    await settle();
    expect(run).toMatchObject(waiting);
    expect(sent()).toEqual([]);
    run.comments = [];
    loop.control('resume');
    expect(run.state).toBe('running');
  });
});

describe('a task with helpers', () => {
  type Msg = Record<string, unknown>;
  // A build in its first task on a Claude session, with a fake CLI.
  async function helped(helpers: string[]) {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const dir = await mkdtemp('/tmp/build-helpers-');
    await writeFile(`${dir}/x.md`, '# X\n\nFinal check: skip\n\n## Tasks\n- [ ] 1. One\n- [ ] 2. Two\n');
    const s = claudeSession(dir);
    const interrupt = vi.fn(async (): Promise<void> => undefined);
    const stopTask = vi.fn(async (_id: string): Promise<void> => undefined);
    const enqueue = vi.fn((_text: string) => undefined);
    Object.assign(s.driver, { lean: true, q: { interrupt, stopTask } });
    const run = s.runs.start({
      kind: 'build',
      sessionId: 's1',
      chatId: s.id,
      cwd: dir,
      title: 'Build: x',
      what: 'x.md',
      provider: 'claude',
      spec: 'x.md',
      auto: false,
      phase: 'task',
    });
    const handle = (msg: Msg) => (s.driver as unknown as { handle: (m: Msg) => void }).handle(msg);
    s.enqueue('the brief');
    // The CLI has read it.
    s.driver.dropInput();
    Object.assign(s, { enqueue });
    for (const id of helpers) {
      const input = { description: `Task ${id}: helper` };
      handle({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Agent', input }], usage: {} } });
      handle({ type: 'system', subtype: 'task_started', task_id: `t${id}`, tool_use_id: id, is_backgrounded: true });
    }
    const settle = () => new Promise((r) => setTimeout(r, 30));
    const text = () => handle({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hi' }], usage: {} } });
    const result = async (subtype = 'success') => {
      const reply = 'Fine.\nROUND: progress Did a part';
      handle({ type: 'result', subtype, uuid: crypto.randomUUID(), result: reply, is_error: subtype !== 'success' });
      await settle();
    };
    const helperEnds = (id: string, status = 'completed') =>
      handle({ type: 'system', subtype: 'task_notification', task_id: `t${id}`, tool_use_id: id, status, summary: '' });
    const sent = () => enqueue.mock.calls.map((c) => c[0]);
    return { s, run: () => s.runs.get(run), handle, text, result, helperEnds, sent, stopTask, interrupt, settle };
  }

  test('stays open until the last helper has ended and the chat has had its turn', async () => {
    const { s, run, text, result, helperEnds, sent } = await helped(['2', '3']);
    await result();
    expect(s.state.session.running).toBe(false);
    expect(run()).toMatchObject({ state: 'running', phase: 'task' });
    expect(sent()).toEqual([]);
    helperEnds('2');
    expect(s.state.session.running).toBe(true);
    text();
    await result();
    expect(sent()).toEqual([]);
    helperEnds('3');
    text();
    await result();
    expect(sent()).toEqual(['/clear']);
  });

  test('wakes the chat when the agent starts no turn for a helper that ended', async () => {
    const { s, result, sent, settle } = await helped(['2', '3']);
    await result();
    vi.useFakeTimers();
    s.log.orphan(['2']);
    vi.advanceTimersByTime(5000);
    vi.useRealTimers();
    await settle();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain('Helper ended: Task 2: helper. 1 helper still runs.');
  });

  test('Pause after this task waits for the helpers', async () => {
    const { s, run, text, result, helperEnds, stopTask } = await helped(['2']);
    await result();
    s.build.control('pause');
    expect(run()).toMatchObject({ state: 'running', pausing: true });
    expect(stopTask).not.toHaveBeenCalled();
    helperEnds('2');
    text();
    await result();
    expect(run()).toMatchObject({ state: 'paused', why: 'Paused by you' });
  });

  test('is told once to start no more helpers at a pause or a limit, and a new number', async () => {
    const { s, result, sent, settle } = await helped(['2', '3']);
    const five = { pct: 20, resetsAt: Date.now() + 60 * 60_000 };
    Object.assign(s.state.session, { usage: { fiveHour: five } });
    Object.assign(s.build, { allowed: 2 });
    await result();
    expect(sent()).toEqual([]);
    s.build.start('/build helpers 3', { auto: false, until: null, spec: null, request: '', helpers: 3 });
    await settle();
    expect(sent().at(-1)).toContain('keep up to 3 helpers running');
    five.pct = 96;
    await result();
    expect(sent().at(-1)).toContain('The usage limit is close: start no more helpers');
    s.build.control('pause');
    await settle();
    expect(sent()).toHaveLength(2);
  });

  test('Pause stops the helpers, and the turn their end starts is stopped too', async () => {
    const { s, run, text, result, helperEnds, sent, stopTask, interrupt } = await helped(['2', '3']);
    await result();
    await s.stop();
    expect(run()).toMatchObject({ state: 'paused', why: 'Paused by you' });
    expect(stopTask.mock.calls.map((c) => c[0])).toEqual(['t2', 't3']);
    helperEnds('2', 'stopped');
    // The CLI ignores an interrupt until the turn has begun.
    expect(interrupt).not.toHaveBeenCalled();
    text();
    expect(interrupt).toHaveBeenCalledTimes(1);
    await result('error_during_execution');
    expect(run()).toMatchObject({ state: 'paused', why: 'Paused by you' });
    expect(sent()).toEqual([]);
  });

  test('Stop on the run stops the helpers, and the turn their end starts is stopped too', async () => {
    const { s, run, text, result, helperEnds, sent, stopTask, interrupt } = await helped(['2', '3']);
    await result();
    s.build.control('stop');
    expect(run()).toMatchObject({ state: 'done', why: 'you stopped it' });
    expect(stopTask.mock.calls.map((c) => c[0])).toEqual(['t2', 't3']);
    helperEnds('2', 'stopped');
    text();
    expect(interrupt).toHaveBeenCalledTimes(1);
    await result('error_during_execution');
    expect(sent()).toEqual([]);
  });

  test('a helper you start in a paused build may report back', async () => {
    const { s, handle, text, result, helperEnds, interrupt } = await helped([]);
    await result();
    s.build.pause();
    Object.assign(s, { enqueue: Object.getPrototypeOf(s).enqueue });
    s.sendPrompt('Look into it with a helper');
    s.driver.dropInput();
    const input = { description: 'Look' };
    handle({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: '9', name: 'Agent', input }], usage: {} },
    });
    handle({ type: 'system', subtype: 'task_started', task_id: 't9', tool_use_id: '9', is_backgrounded: true });
    await result();
    helperEnds('9');
    text();
    expect(interrupt).not.toHaveBeenCalled();
  });

  test('helpers without activity are stopped, which wakes the chat', async () => {
    const { s, run, result, stopTask } = await helped(['2']);
    await result();
    s.build.stalled();
    expect(stopTask).toHaveBeenCalledTimes(1);
    expect(run()?.state).toBe('running');
  });
});
