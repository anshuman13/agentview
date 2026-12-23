import { afterEach, beforeEach, expect, it, vi } from 'bun:test';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { waitFor } from '../../../../../testing.js';
import { claudeSession } from '../testSession.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'tasks-'));
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

it('reads the output of a background command and when it last grew', async () => {
  const s = claudeSession('/tmp/project');
  const { handle } = s.driver as unknown as { handle(m: unknown): void };
  const tell = (m: object) => handle.call(s.driver, m);
  const file = path.join(dir, 'b1.output');
  const prints = (text: string, second: number) => {
    writeFileSync(file, text);
    utimesSync(file, second, second);
  };
  const polled = async (activeAt: number) => {
    vi.advanceTimersByTime(2000);
    await waitFor(() => expect(s.driver.runningTasks?.()).toMatchObject([{ activeAt }]));
  };
  prints('one\n', 1000);
  s.pushEvent({ id: 'c', kind: 'tool_use', name: 'Bash', input: { command: 'tests' }, summary: '', at: Date.now() });
  tell({
    type: 'system',
    subtype: 'task_started',
    task_id: 'b1',
    tool_use_id: 'c',
    description: 'tests',
    task_type: 'local_bash',
    is_backgrounded: true,
  });
  // The words of the CLI, with a full stop right after the path.
  const content = `Command running in background with ID: b1. Output is being written to: ${file}. You will be notified when it completes.`;
  tell({
    type: 'user',
    parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c', content }] },
  });
  await polled(1_000_000);
  await waitFor(() => expect(s.state.session.shells).toMatchObject([{ output: 'one' }]));
  prints('one\ntwo\n', 2000);
  await polled(2_000_000);
  await waitFor(() => expect(s.state.session.shells).toMatchObject([{ output: 'one\ntwo' }]));
});
