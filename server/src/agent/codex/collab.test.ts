import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'bun:test';
import type { AgentEvent, ChatEvent } from '../../../../shared/protocol.js';
import type { CollabItem } from './protocol.js';
import { CodexStream } from './stream.js';
import { readThread } from './transcripts.js';

const lines = readFileSync(new URL('./fixtures/collab.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l) as { method: string; params: any });

function sink() {
  const events: ChatEvent[] = [];
  const results: unknown[] = [];
  const session: unknown[] = [];
  const agents = () => events.filter((e): e is AgentEvent => e.kind === 'agent').map((a) => ({ ...a }));
  const stream = new CodexStream({
    cwd: '/tmp/proj',
    state: { session: {} } as never,
    limit: () => false,
    pushEvent: (ev) => void events.push(ev),
    emit: () => undefined,
    system: () => undefined,
    setSession: (p) => void session.push(p),
    turnResult: (r) => void results.push(r),
    compacted: () => undefined,
    noteFile: () => undefined,
    captureEdit: () => undefined,
    agentOf: (id) => events.find((e): e is AgentEvent => e.kind === 'agent' && e.toolUseId === id),
  });
  return { events, results, session, agents, stream };
}

const collab = (
  id: string,
  tool: CollabItem['tool'],
  states: CollabItem['agentsStates'] = {},
  receivers = ['a1'],
): CollabItem => ({
  type: 'collabAgentToolCall',
  id,
  tool,
  status: 'completed',
  senderThreadId: 't1',
  receiverThreadIds: receivers,
  prompt: tool === 'spawnAgent' ? 'Check it' : null,
  agentsStates: states,
});

function spawned() {
  const s = sink();
  s.stream.handle('item/started', { threadId: 't1', item: collab('s1', 'spawnAgent') });
  return s;
}

const endedBy = (status: string) => {
  const s = spawned();
  s.stream.handle('item/completed', {
    threadId: 't1',
    item: collab('w1', 'wait', { a1: { status: status as never, message: status === 'errored' ? 'boom' : null } }),
  });
  return s;
};

describe('CodexCollab', () => {
  it('turns a spawn, a wait and a completed agent into one running and then one done agent', () => {
    const { events, agents, stream, results, session } = sink();
    let running: AgentEvent[] = [];
    for (const l of lines) {
      stream.handle(l.method, l.params);
      if (l.params.item?.id === 'w1' && l.method === 'item/started') running = agents();
    }
    expect(running).toHaveLength(1);
    expect(running[0]).toMatchObject({
      toolUseId: 's1',
      status: 'running',
      description: 'Find the failing test',
      model: 'gpt-5.5 high',
      endedAt: null,
    });
    const done = agents();
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ status: 'done', endedAt: expect.any(Number) });
    expect(events.find((e) => e.id === 's1')).toMatchObject({
      kind: 'tool_use',
      name: 'Agent',
      input: { description: 'Find the failing test' },
    });
    expect(events.filter((e) => e.kind === 'tool_result' && e.toolUseId === 's1')).toMatchObject([
      { text: 'stream.test.ts fails on line 12.', isError: false },
    ]);
    // The child's steps nest under the spawn, including the one that came before the spawn named its thread.
    expect(events.find((e) => e.id === 'ac1')).toMatchObject({ kind: 'tool_use', name: 'Bash', parent: 's1' });
    expect(events.find((e) => e.kind === 'tool_result' && e.toolUseId === 'ac1')).toMatchObject({
      parent: 's1',
      isError: true,
    });
    expect(events.find((e) => e.id === 'am1')).toMatchObject({ kind: 'assistant', parent: 's1' });
    expect(events.find((e) => e.id === 'w1')).toMatchObject({ kind: 'tool_use', name: 'wait' });
    expect(events.some((e) => 'parent' in e && e.parent && e.parent !== 's1')).toBe(false);
    // The child's turn and usage are not the chat's.
    expect(results).toEqual([]);
    expect(session).toEqual([]);
  });

  it('maps errored to failed and interrupted and shutdown to stopped', () => {
    expect(endedBy('errored').agents()[0]).toMatchObject({ status: 'failed' });
    expect(endedBy('errored').events.find((e) => e.kind === 'tool_result' && e.toolUseId === 's1')).toMatchObject({
      text: 'boom',
      isError: true,
    });
    expect(endedBy('interrupted').agents()[0]).toMatchObject({ status: 'stopped' });
    expect(endedBy('shutdown').events.find((e) => e.kind === 'tool_result' && e.toolUseId === 's1')).toMatchObject({
      stopped: true,
      isError: false,
    });
    expect(endedBy('running').agents()[0]).toMatchObject({ status: 'running', endedAt: null });
  });

  it('tracks the running turn of the sub-agent thread behind an Agent step', () => {
    const s = spawned();
    expect(s.stream.runningTurn('s1')).toBeNull();
    s.stream.handle('turn/started', { threadId: 'a1', turn: { id: 'aturn1', items: [], status: 'inProgress' } });
    expect(s.stream.runningTurn('s1')).toEqual({ threadId: 'a1', turnId: 'aturn1' });
    expect(s.stream.runningTurn('other')).toBeNull();
    s.stream.handle('turn/completed', { threadId: 'a1', turn: { id: 'aturn1', items: [], status: 'completed' } });
    expect(s.stream.runningTurn('s1')).toBeNull();
    expect(s.results).toEqual([]);
  });

  it('marks a spawn that failed to start as failed', () => {
    const s = sink();
    s.stream.handle('item/started', {
      threadId: 't1',
      item: { ...collab('s1', 'spawnAgent', {}, []), status: 'inProgress' },
    });
    s.stream.handle('item/completed', {
      threadId: 't1',
      item: { ...collab('s1', 'spawnAgent', {}, []), status: 'failed' },
    });
    expect(s.agents()[0]).toMatchObject({ status: 'failed' });
  });

  it('maps a 0.172 subAgentActivity spawn to an Agent step that ends with its thread turn', () => {
    const s = sink();
    const item = {
      type: 'subAgentActivity',
      id: 'c1',
      kind: 'started',
      agentThreadId: 'a2',
      agentPath: '/root/sleep_and_report',
    };
    s.stream.handle('item/started', { threadId: 't1', item });
    s.stream.handle('item/completed', { threadId: 't1', item });
    s.stream.handle('turn/started', { threadId: 'a2', turn: { id: 'aturn2', items: [], status: 'inProgress' } });
    s.stream.handle('item/started', {
      threadId: 'a2',
      item: {
        type: 'commandExecution',
        id: 'x1',
        command: 'sleep 90',
        cwd: '/tmp/proj',
        status: 'inProgress',
        aggregatedOutput: null,
        exitCode: null,
      },
    });
    expect(s.events.find((e) => e.id === 'c1')).toMatchObject({
      kind: 'tool_use',
      name: 'Agent',
      input: { description: 'sleep and report' },
    });
    expect(s.events.find((e) => e.id === 'x1')).toMatchObject({ parent: 'c1' });
    expect(s.stream.runningTurn('c1')).toEqual({ threadId: 'a2', turnId: 'aturn2' });
    s.stream.handle('turn/completed', { threadId: 'a2', turn: { id: 'aturn2', items: [], status: 'interrupted' } });
    expect(s.agents()).toHaveLength(1);
    expect(s.agents()[0]).toMatchObject({ status: 'stopped' });
    expect(s.events.find((e) => e.id === 'c1:result')).toMatchObject({ stopped: true });
    expect(s.results).toEqual([]);
  });
});

describe('Codex sub-agents on reload', () => {
  const completed = (thread: string) =>
    lines.filter((l) => l.method === 'item/completed' && l.params.threadId === thread).map((l) => l.params.item);
  const turn = (id: string, items: unknown[]) => ({
    id,
    items,
    status: 'completed',
    startedAt: 1794249401,
    error: null,
  });
  const main = {
    id: 't1',
    cwd: '/tmp/proj',
    path: null,
    preview: '',
    name: null,
    updatedAt: 1794249403,
    turns: [turn('turn1', completed('t1'))],
  };
  const child = {
    ...main,
    id: 'a1',
    parentThreadId: 't1',
    turns: [
      turn('aturn1', [
        { type: 'userMessage', id: 'au1', content: [{ type: 'text', text: 'Find the failing test' }] },
        ...completed('a1'),
      ]),
    ],
  };

  it('rebuilds the same agent rows from thread/read of the receiver threads', async () => {
    const reads: string[] = [];
    const rpc = {
      request: async <T>(_m: string, p: { threadId: string }) => {
        reads.push(p.threadId);
        return { thread: p.threadId === 't1' ? main : child } as T;
      },
    };
    const events = (await readThread(rpc, 't1'))!;
    expect(reads).toEqual(['t1', 'a1']);
    const live = sink();
    for (const l of lines) live.stream.handle(l.method, l.params);
    const rows = (evs: ChatEvent[]) =>
      evs
        .filter((e): e is AgentEvent => e.kind === 'agent')
        .map(({ toolUseId, description, model, status, prompt }) => ({
          toolUseId,
          description,
          model,
          status,
          prompt,
        }));
    expect(rows(events)).toEqual(rows(live.events));
    expect(rows(events)[0].status).toBe('done');
    const steps = (evs: ChatEvent[]) =>
      evs.filter((e) => 'parent' in e && e.parent).map((e) => [e.id, e.kind, (e as { parent?: string }).parent]);
    expect(steps(events)).toEqual(steps(live.events));
    expect(steps(events).length).toBeGreaterThan(0);
    expect(events.some((e) => e.id === 'au1')).toBe(false);
  });
});
