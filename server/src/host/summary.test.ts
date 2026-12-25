import { describe, expect, it } from 'bun:test';
import { needsState } from '../../../shared/chat/needsYou.js';
import type { AgentSession } from '../session/session.js';
import { openTool, summary } from './summary.js';

const chat = (text: string, title = '') =>
  ({
    id: 'c1',
    cwd: '/repo',
    title,
    titleFrom: 0,
    created: 1,
    plans: { ready: false },
    state: {
      events: [{ kind: 'user', text, at: 2 }],
      pending: [],
      status: '',
      session: { running: false, mcp: [], sessionId: 's1' },
    },
  }) as unknown as AgentSession;

const title = (c: AgentSession) =>
  summary(c, { stalled: false, unseen: false, run: undefined, refresh: () => undefined }).title;

describe('summary title', () => {
  it('drops a leading chat mention from the first prompt', () => {
    expect(title(chat('@chat:3f2a9c1e-0000-4000-8000-000000000000 also check the importer'))).toBe(
      'also check the importer',
    );
  });
  it('names a side fork from its first question, not the copied history', () => {
    const c = chat('the parent question');
    c.state.events.push({ kind: 'user', text: 'what does this flag do', at: 3 } as never);
    Object.assign(c, { titleFrom: 1 });
    expect(title(c)).toBe('what does this flag do');
    expect(title(chat('the parent question'))).toBe('the parent question');
  });
});

it('needs you for a plan that is ready, but not while it works', () => {
  const says = (running: boolean) => {
    const c = chat('x');
    Object.assign(c, { plans: { ready: true } });
    c.state.session.running = running;
    const s = summary(c, { stalled: false, unseen: false, run: undefined, refresh: () => undefined });
    return [s.pending, s.ask, needsState(s)];
  };
  expect(says(false)).toEqual([1, 'Build plan', 'needs']);
  expect(says(true)).toEqual([0, undefined, 'running']);
});

it('counts no request you put off, and says when it comes back', () => {
  const c = chat('x');
  c.state.session.running = true;
  const says = (...until: (number | undefined)[]) => {
    c.state.pending = until.map((u, i) => ({ id: `${i}`, kind: 'question', questions: [], until: u }));
    const s = summary(c, { stalled: false, unseen: false, run: undefined, refresh: () => undefined });
    return [s.pending, s.later, s.request?.id, needsState(s)];
  };
  expect(says(900, undefined)).toEqual([1, 900, '1', 'needs']);
  expect(says(900, 500)).toEqual([0, 500, undefined, 'later']);
});

describe('openTool', () => {
  const running = (events: unknown[], on = true) =>
    ({
      ...chat('x'),
      state: { events, pending: [], status: '', session: { running: on, mcp: [], sessionId: 's1' } },
    }) as unknown as AgentSession;
  const use = (id: string, name: string, at: number) => ({ id, kind: 'tool_use', name, input: {}, summary: '', at });
  const done = (id: string) => ({ id: `r${id}`, kind: 'tool_result', toolUseId: id, text: '', isError: false, at: 9 });

  it('names the newest tool call that has not returned', () => {
    expect(openTool(running([use('a', 'Bash', 5)]))).toEqual({ name: 'Bash', since: 5 });
    expect(openTool(running([use('a', 'Task', 5), use('b', 'Bash', 6)]))).toEqual({ name: 'Bash', since: 6 });
    expect(openTool(running([use('a', 'Task', 5), use('b', 'Bash', 6), done('b')]))).toEqual({
      name: 'Task',
      since: 5,
    });
  });
  it('is empty once every call returned, the turn ended or the chat is idle', () => {
    expect(openTool(running([use('a', 'Bash', 5), done('a')]))).toBeUndefined();
    expect(
      openTool(running([use('a', 'Bash', 5), { id: 'e', kind: 'result', text: '', isError: false, at: 7 }])),
    ).toBeUndefined();
    expect(openTool(running([use('a', 'Bash', 5)], false))).toBeUndefined();
  });
});
