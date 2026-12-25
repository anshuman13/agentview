import { describe, expect, it } from 'bun:test';
import type { ChatEvent } from '../../../shared/protocol.js';
import { agentEvent } from '../agent/claude/sessions/transcript.js';
import { toolUseEvent } from '../agent/steps.js';
import { stepPage, workRows, type Now } from './work.js';

const idle: Now = { running: false, shells: [], canStop: true };
const ran = (id: string, at: number, parent?: string) => toolUseEvent(id, 'Bash', { command: `run ${id}` }, at, parent);
const result = (toolUseId: string, at: number, more = {}): ChatEvent => ({
  id: `${toolUseId}:r${at}`,
  kind: 'tool_result',
  toolUseId,
  text: 'ok',
  isError: false,
  at,
  ...more,
});
const left = (id: string, at: number) =>
  result(id, at, {
    text: `Command running in background with ID: ${id}. Output is being written to: /tmp/x/tasks/${id}.output. You will be told.`,
  });

describe('all work', () => {
  it('has each agent and command once, and the steps of an agent only on its page', () => {
    const agent = { ...agentEvent('a', { description: 'Move the rules', prompt: 'Move them' }, 1) };
    const events = [
      toolUseEvent('a', 'Agent', {}, 1),
      { ...agent, status: 'done' as const, endedAt: 9 },
      ran('in', 2, 'a'),
      result('in', 3, { parent: 'a' }),
      result('a', 9, { text: 'Moved' }),
      toolUseEvent('read', 'Read', { file_path: '/a' }, 10),
      ran('ok', 11),
      result('ok', 12),
      ran('bad', 13),
      result('bad', 14, { isError: true }),
      ran('no', 15),
      result('no', 16, { isError: true, text: 'User denied this action in the Mekk UI.' }),
    ];
    expect(workRows(events, idle).map((r) => [r.id, r.title, r.state, r.endedAt])).toEqual([
      ['a', 'Move the rules', 'done', 9],
      ['ok', 'run ok', 'done', 12],
      ['bad', 'run bad', 'failed', 14],
      ['no', 'run no', 'stopped', 16],
    ]);
    const page = stepPage(events, 'a', idle);
    expect(page).toMatchObject({ prompt: 'Move them', report: 'Moved' });
    expect(page?.events?.map((e) => e.id)).toEqual(['in', 'in:r3']);
    expect(stepPage(events, 'gone', idle)).toBeNull();
  });

  it('knows how a command left running ended, and that it stopped with a restart', () => {
    const events = [ran('b', 1), left('b', 2)];
    const shell = { toolUseId: 'b', label: 'b', startedAt: 1 };
    const state = (now: Partial<Now>, list = events) => workRows(list, { ...idle, ...now })[0];
    expect(state({ shells: [shell] })).toMatchObject({ state: 'running', stop: true });
    expect(state({ shells: [{ ...shell, endedAt: 5, failed: true }] })).toMatchObject({ state: 'failed', endedAt: 5 });
    expect(state({})).toMatchObject({ state: 'stopped' });
    expect(state({}, [...events, result('b', 8)])).toMatchObject({ state: 'done', endedAt: 8 });
    expect(stepPage(events, 'b', idle)?.file).toBe('/tmp/x/tasks/b.output');
  });

  it('has a command in the running turn as working, and one whose turn ended without a result as stopped', () => {
    expect(workRows([ran('c', 1)], { ...idle, running: true })[0].state).toBe('running');
    expect(workRows([ran('c', 1)], idle)[0].state).toBe('stopped');
  });
});
