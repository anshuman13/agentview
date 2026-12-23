import { expect, it } from 'bun:test';
import type { AgentSession } from '../../session/session.js';
import { crashSaved, parseSaved, runningAgents } from './restore.js';

it('keeps a valid stopped entry and drops a malformed one', () => {
  const stopped = { midTurn: true, tasks: [{ description: 'build', tool: 'Workflow', runId: 'wf_abc' }] };
  expect(parseSaved(JSON.stringify({ chats: [{ sessionId: 'a', stopped }] }))?.chats[0].stopped).toEqual(stopped);
  const bad = parseSaved(
    JSON.stringify({
      chats: [
        { sessionId: 'a', stopped: { midTurn: true, tasks: [{ tool: 'Bash' }] } },
        { sessionId: 'b', stopped: { tasks: 'x' } },
      ],
    }),
  );
  expect(bad?.chats.map((c) => c.sessionId)).toEqual(['a', 'b']);
  expect(bad?.chats.some((c) => 'stopped' in c)).toBe(false);
});

it('lists running agents oldest first and leaves out ended ones', () => {
  const agent = (toolUseId: string, status: string, startedAt: number, group?: string) => ({
    kind: 'agent',
    toolUseId,
    description: toolUseId,
    subagentType: 'implementer',
    prompt: '',
    status,
    startedAt,
    group,
  });
  const chat = {
    state: { events: [agent('b', 'running', 20, 'build'), agent('x', 'done', 5), agent('a', 'running', 10)] },
  } as unknown as AgentSession;
  expect(runningAgents(chat)).toEqual([
    { id: 'a', description: 'a', type: 'implementer', startedAt: 10 },
    { id: 'b', description: 'b', type: 'implementer', group: 'build', startedAt: 20 },
  ]);
  expect(runningAgents({ state: { events: [agent('x', 'done', 5)] } } as unknown as AgentSession)).toEqual([]);
});

it('saves every open chat for a crash with its scheduled jobs, like a clean exit', () => {
  const crons = [{ schedule: '*/5 * * * *', prompt: 'check the build', recurring: true }];
  const chats = [
    { id: 'idle', sessionId: 's-idle' },
    { id: 'cron', sessionId: 's-cron', crons },
    { id: 'new', sessionId: null as unknown as string },
  ];
  expect(crashSaved(chats)).toEqual([
    { sessionId: 's-idle', crons: [] },
    { sessionId: 's-cron', crons },
  ]);
});

it('saves the queued messages of every chat for a crash, with or without a run', () => {
  const queued = [{ id: 'm1', text: 'after this, push' }];
  const chats = [
    { id: 'b', sessionId: 's-b', queued },
    { id: 'q', sessionId: 's-q', queued, held: { until: 5 } },
    { id: 'idle', sessionId: 's-idle', queued: [] },
  ];
  expect(crashSaved(chats)).toEqual([
    { sessionId: 's-b', crons: [], queued },
    { sessionId: 's-q', crons: [], queued, held: { until: 5 } },
    { sessionId: 's-idle', crons: [] },
  ]);
});
