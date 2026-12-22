import { afterEach, beforeEach, expect, it, vi } from 'bun:test';
import { claudeSession } from '../testSession.js';
import { REPORTED_AFTER } from './longCommand.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function working() {
  const s = claudeSession('/tmp/project');
  const move = vi.fn(async (_toolUseId: string) => true);
  Object.assign(s.driver, { q: { backgroundTasks: move, cancelAsyncMessage: async () => true } });
  const { handle, handed } = s.driver as unknown as {
    handle(m: unknown): void;
    handed: { messages: Map<string, { uuid: string }> };
  };
  const tell = (m: object) => handle.call(s.driver, m);
  s.sendPrompt('work');
  const report = (id: string, state: string) =>
    tell({ type: 'command_lifecycle', command_uuid: handed.messages.get(id)?.uuid, state });
  return {
    s,
    move,
    report,
    // The CLI reports a command after its first seconds, so it has run REPORTED_AFTER when this returns.
    command: (id: string, parent?: string, background = false) => {
      s.pushEvent({
        id,
        kind: 'tool_use',
        name: 'Bash',
        input: {},
        summary: '',
        at: Date.now(),
        ...(parent && { parent }),
      });
      vi.advanceTimersByTime(REPORTED_AFTER);
      tell({
        type: 'system',
        subtype: 'task_started',
        task_id: `task-${id}`,
        tool_use_id: id,
        description: id,
        task_type: 'local_bash',
        is_backgrounded: background,
      });
    },
    ends: (id: string) =>
      tell({
        type: 'system',
        subtype: 'task_notification',
        task_id: `task-${id}`,
        tool_use_id: id,
        status: 'completed',
      }),
    message: async (id: string) => {
      await s.queueNext('hello', id);
      report(id, 'queued');
    },
  };
}

it('moves a command that ran 5 seconds once, as soon as a message waits', async () => {
  const { move, command, message } = working();
  command('long');
  vi.advanceTimersByTime(10_000);
  expect(move).not.toHaveBeenCalled();
  await message('m1');
  await message('m2');
  vi.advanceTimersByTime(60_000);
  expect(move.mock.calls).toEqual([['long']]);
});

it('waits until a younger command has run 5 seconds, also when the message came first', async () => {
  const { move, command, message } = working();
  await message('m1');
  command('young');
  vi.advanceTimersByTime(1900);
  expect(move).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200);
  expect(move.mock.calls).toEqual([['young']]);
});

it('moves nothing when the command ends before 5 seconds, or when nothing runs', async () => {
  const { move, command, ends, message } = working();
  await message('m1');
  vi.advanceTimersByTime(10_000);
  command('short');
  vi.advanceTimersByTime(1000);
  ends('short');
  vi.advanceTimersByTime(60_000);
  expect(move).not.toHaveBeenCalled();
});

it('moves nothing for a message that was read or taken back meanwhile', async () => {
  for (const state of ['started', 'cancelled']) {
    const { move, command, message, report } = working();
    command('long');
    await message('m1');
    report('m1', state);
    vi.advanceTimersByTime(60_000);
    expect(move).not.toHaveBeenCalled();
  }
});

it("leaves a subagent's command and one already in the background alone", async () => {
  const { move, command, message } = working();
  command('sub', 'agent-1');
  command('background', undefined, true);
  await message('m1');
  vi.advanceTimersByTime(60_000);
  expect(move).not.toHaveBeenCalled();
});
