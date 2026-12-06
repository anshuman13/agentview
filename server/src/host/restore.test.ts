import { expect, it } from 'bun:test';
import type { ChatEvent } from '../../../shared/protocol.js';
import type { AgentSession } from '../session/session.js';
import { resumePrompt } from '../session/resume.js';
import { Runs } from '../session/build/runs.js';
import { busyWhy, crashSaved, parseSaved, runningAgents, stoppedOf } from './restore.js';

const events: ChatEvent[] = [
  { id: 'w1', kind: 'tool_use', name: 'Workflow', input: { scriptPath: '/p/build.js' }, summary: '', at: 0 },
  { id: 'r1', kind: 'tool_result', toolUseId: 'w1', text: 'Started.\nRun ID: wf_abc', isError: false, at: 0 },
];

it('records a running workflow with its run id and script path', () => {
  const tasks = [
    { toolUseId: 'w1', tool: 'Workflow', description: 'build' },
    { toolUseId: 'b1', tool: 'Bash', description: 'watch' },
  ];
  expect(stoppedOf(events, tasks, false)).toEqual({
    midTurn: false,
    tasks: [
      { description: 'build', tool: 'Workflow', runId: 'wf_abc', scriptPath: '/p/build.js' },
      { description: 'watch', tool: 'Bash' },
    ],
  });
});

it('records nothing for an idle chat without tasks', () => {
  expect(stoppedOf(events, [], false)).toBeUndefined();
  expect(stoppedOf(events, [], true)).toEqual({ midTurn: true, tasks: [] });
});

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

it('asks Claude to resume workflows by run id', () => {
  const text = resumePrompt({
    midTurn: true,
    tasks: [{ description: 'build', tool: 'Workflow', runId: 'wf_abc', scriptPath: '/p/build.js' }],
  });
  expect(text).toContain('wf_abc');
  expect(text).toContain('resumeFromRunId');
  expect(text).toContain('/p/build.js');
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

it('returns null for input that is not a saved chat list', () => {
  expect(parseSaved('{}')).toBeNull();
  expect(parseSaved('null')).toBeNull();
  expect(parseSaved('not json')).toBeNull();
  expect(parseSaved('{"chats":"x"}')).toBeNull();
});

it('fills in missing crons and drops entries without a session id', () => {
  const r = parseSaved(
    '{"view":"a","chats":[{"sessionId":"a"},{"crons":[]},null,{"sessionId":"b","crons":[{"id":"c"}]}]}',
  );
  expect<unknown>(r).toEqual({
    view: 'a',
    chats: [
      { sessionId: 'a', crons: [] },
      { sessionId: 'b', crons: [{ id: 'c' }] },
    ],
  });
});

it('says why a busy chat holds a restart', () => {
  const chat = ({
    running = false,
    compacting = false,
    pending = [] as unknown[],
    events = [] as unknown[],
    tasks = [] as unknown[],
  } = {}) =>
    ({
      state: { session: { running, compacting }, pending, events },
      driver: { runningTasks: () => tasks },
    }) as unknown as AgentSession;
  expect(busyWhy(chat(), false)).toBeUndefined();
  expect(busyWhy(chat({ running: true }), false)).toBe('turn running');
  expect(busyWhy(chat({ compacting: true }), false)).toBe('turn running');
  expect(busyWhy(chat({ running: true }), true)).toBe('build task running');
  expect(busyWhy(chat({ running: true, pending: [{}] }), true)).toBe('waiting for approval');
  expect(busyWhy(chat({ events: [{ kind: 'agent', toolUseId: 'a', status: 'running', startedAt: 1 }] }), false)).toBe(
    'background agent',
  );
  expect(busyWhy(chat({ tasks: [{ toolUseId: 'b' }] }), true)).toBe('background agent');
  expect(busyWhy(chat({ pending: [{}] }), false)).toBeUndefined();
});

it('saves every chat with an open run for a crash, not only job chats', () => {
  const runs = new Runs();
  const start = (kind: 'job' | 'build' | 'tries', chatId: string) =>
    runs.start({ kind, sessionId: `s-${chatId}`, chatId, title: 't', what: 'w', provider: 'claude' });
  start('build', 'b');
  start('job', 'j');
  runs.update(start('tries', 'd'), { state: 'done' });
  const chats = ['b', 'j', 'd', 'idle'].map((id) => ({ id, sessionId: `s-${id}` }));
  chats.push({ id: 'new', sessionId: null as unknown as string });
  expect(crashSaved(chats, runs).map((c) => c.sessionId)).toEqual(['s-b', 's-j']);
});

it('saves the queued messages of every chat for a crash, with or without a run', () => {
  const runs = new Runs();
  runs.start({ kind: 'build', sessionId: 's-b', chatId: 'b', title: 't', what: 'w', provider: 'claude' });
  const queued = [{ id: 'm1', text: 'after this, push' }];
  const chats = [
    { id: 'b', sessionId: 's-b', queued },
    { id: 'q', sessionId: 's-q', queued },
    { id: 'idle', sessionId: 's-idle', queued: [] },
  ];
  expect(crashSaved(chats, runs)).toEqual([
    { sessionId: 's-b', crons: [], queued },
    { sessionId: 's-q', crons: [], queued },
  ]);
});
