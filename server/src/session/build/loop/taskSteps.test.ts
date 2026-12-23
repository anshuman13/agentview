import { expect, test } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import type { ChatEvent } from '../../../../../shared/protocol.js';
import { claudeSession } from '../../../agent/claude/testSession.js';
import { liveAgents } from '../../../host/restore/restore.js';
import { runsCheck } from './taskSteps.js';

type Msg = Record<string, unknown>;

async function build(lines = ['One', 'Two', 'Three']) {
  const dir = await mkdtemp('/tmp/task-steps-');
  const spec = (ticked: number[] = [], text = lines) =>
    writeFile(
      `${dir}/x.md`,
      `# X\n\n## Tasks\n${text.map((l, i) => `- [${ticked.includes(i + 1) ? 'x' : ' '}] ${l}\n`).join('')}`,
    );
  await spec();
  const s = claudeSession(dir);
  const id = s.runs.start({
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
  const run = () => s.runs.get(id);
  const handle = (msg: Msg) => (s.driver as unknown as { handle: (m: Msg) => void }).handle(msg);
  let calls = 0;
  const use = (name: string, input: Msg, parent?: string, tool = `u${++calls}`) =>
    handle({
      type: 'assistant',
      ...(parent && { parent_tool_use_id: parent }),
      message: { content: [{ type: 'tool_use', id: tool, name, input }], usage: {} },
    });
  const bash = (command: string, parent?: string) => use('Bash', { command }, parent);
  const starts = (helper: string, n: number) => {
    use('Agent', { description: `Task ${n}: part` }, undefined, helper);
    handle({
      type: 'system',
      subtype: 'task_started',
      task_id: `t${helper}`,
      tool_use_id: helper,
      is_backgrounded: true,
    });
  };
  const ends = (helper: string, summary = 'Done', status = 'completed') =>
    handle({
      type: 'system',
      subtype: 'task_notification',
      task_id: `t${helper}`,
      tool_use_id: helper,
      status,
      summary,
    });
  const tasks = async () =>
    (await s.build.flow(liveAgents(s.state.events as ChatEvent[])))?.lanes.flatMap((l) => l.tasks) ?? [];
  const steps = async () => (await tasks()).map((t) => (t.state === 'working' ? t.step : t.state));
  return { s, run, spec, use, bash, starts, ends, tasks, steps };
}

test('a task goes through its steps, with one signal for each', async () => {
  const { s, run, spec, use, bash, starts, ends, tasks, steps } = await build(['One (in progress: build)', 'Two']);
  await s.build.specChanged();
  const signals = [run()?.specAt];
  const moved = () => {
    const at = run()?.specAt;
    if (at !== signals.at(-1)) signals.push(at);
    Bun.sleepSync(2);
    return signals.length - 1;
  };
  starts('a', 1);
  expect(moved()).toBe(1);
  expect((await tasks())[0]).toMatchObject({ state: 'working', step: 'build', agent: 'Helper 1', agentId: 'a' });

  bash('git merge --ff-only 1111111', 'a');
  bash('bun run verify', 'a');
  expect(moved()).toBe(1);
  use('Edit', { file_path: '/x/a.ts', old_string: 'a', new_string: 'b' }, 'a');
  bash('cat scripts/check.sh; bun run verify --list', 'a');
  expect(moved()).toBe(1);
  expect(await steps()).toEqual(['build', 'waiting']);

  bash('cd server && bun test a.test.ts 2>&1 | tail', 'a');
  expect(moved()).toBe(2);
  use('Write', { file_path: '/x/a.ts', content: 'c' }, 'a');
  bash('bun run verify', 'a');
  expect(moved()).toBe(2);
  expect(await steps()).toEqual(['test', 'waiting']);

  ends('a');
  expect(moved()).toBe(3);
  expect((await tasks())[0]).toMatchObject({ state: 'working', step: 'evaluate', agent: 'Main agent' });
  bash('git diff main; git merge-base main HEAD');
  expect(moved()).toBe(3);

  bash('git -C /x cherry-pick 2222222');
  expect(moved()).toBe(4);
  expect((await tasks())[0]).toMatchObject({ state: 'working', step: 'merge' });
  await spec([1]);
  expect((await tasks())[0].state).toBe('merged');
  expect(moved()).toBe(4);
});

test('two helpers keep their own steps, and the merge goes by commit or worktree', async () => {
  const { bash, starts, ends, steps } = await build();
  starts('a', 1);
  starts('b', 2);
  bash("python3 - <<'E'\nopen('a','w').write('x')\nE\n./gradlew test", 'b');
  expect(await steps()).toEqual(['build', 'test', 'waiting']);
  ends('b', 'Commit abcdef1234 on 9999999, in /x/worktrees/agent-b2');
  expect(await steps()).toEqual(['build', 'evaluate', 'waiting']);
  ends('a', 'Commit 1234567 on 9999999');
  bash('git cherry-pick 9999999');
  expect(await steps()).toEqual(['evaluate', 'evaluate', 'waiting']);
  bash('git merge worktree-agent-b2');
  expect(await steps()).toEqual(['evaluate', 'merge', 'waiting']);
  bash('for h in 1234567890; do git cherry-pick $h; done');
  expect(await steps()).toEqual(['merge', 'merge', 'waiting']);
});

test('a merge that names nothing is for the one open task whose helper ended', async () => {
  const { spec, bash, starts, ends, steps } = await build();
  for (const [i, id] of ['a', 'b', 'c'].entries()) starts(id, i + 1);
  ends('a');
  ends('b', 'Commit 1234567');
  await spec([1]);
  ends('c', 'Broke', 'failed');
  bash('git cherry-pick --abort');
  expect(await steps()).toEqual(['merged', 'evaluate', 'waiting']);
  bash('git merge part-two');
  expect(await steps()).toEqual(['merged', 'merge', 'waiting']);
});

test('a stopped helper leaves its task, and a new one starts at Build', async () => {
  const { run, starts, ends, bash, steps } = await build(['One (in progress: build)', 'Two']);
  starts('a', 1);
  bash('git commit -qm x; bun test', 'a');
  expect(await steps()).toEqual(['test', 'waiting']);
  ends('a', 'Stopped', 'stopped');
  expect(run()?.steps).toEqual({});
  starts('b', 1);
  expect(await steps()).toEqual(['build', 'waiting']);
  ends('b');
  expect(await steps()).toEqual(['evaluate', 'waiting']);
  starts('c', 1);
  expect(await steps()).toEqual(['build', 'waiting']);
});

test('a question blocks one task and leaves the others at their step', async () => {
  const { s, starts, ends, tasks } = await build();
  for (const [i, id] of ['a', 'b'].entries()) starts(id, i + 1);
  ends('a');
  ends('b');
  s.state.pending.push({} as never);
  expect((await tasks()).map((t) => t.state)).toEqual(['blocked', 'working', 'waiting']);
});

test('a paused build shows the step without an agent', async () => {
  const { s, run, starts, ends, tasks } = await build();
  starts('a', 1);
  ends('a');
  s.runs.update(run()?.id, { state: 'paused', why: 'Paused by you' });
  expect((await tasks())[0]).toEqual({ n: 1, text: 'One', step: 'evaluate', state: 'started' });
});

test('what runs a check', () => {
  const yes = [
    'bun run verify 2>&1 | tail',
    'cd x && ./env.sh cargo test',
    "perl -e 'alarm 60; exec @ARGV' ./gradlew -q test",
    'android/check.sh',
    'bun run --cwd server check',
  ];
  const no = [
    'cat android/check.sh',
    'grep -n "bun test" a',
    "cat > a.md <<'E'\nbun run verify\nE",
    'cargo fmt',
    'T=./gradlew',
  ];
  expect(yes.filter((c) => !runsCheck(c))).toEqual([]);
  expect(no.filter(runsCheck)).toEqual([]);
});
