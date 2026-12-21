import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { ROW_WINDOW, type ChatEvent, type LiveChat, type ServerMessage } from '../../../shared/protocol';

import { stubGlobal, unstubAllGlobals } from '../../../testing';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

const noop = () => {
  // A stub: the code under test may call it, and the test has nothing to check there.
};

type Source = { onmessage?: (e: { data: string; lastEventId: string }) => void };
const es = { last: null as Source | null };
stubGlobal('window', { addEventListener: noop, location: {} });
stubGlobal('document', { hidden: false, title: '', visibilityState: 'visible', addEventListener: noop });
stubGlobal(
  'EventSource',
  class implements Source {
    static CLOSED = 2;
    readyState = 1;
    onmessage?: Source['onmessage'];
    constructor() {
      es.last = this;
    }
    addEventListener = noop;
    close = noop;
  },
);

const { connect, getState, send, switchedMac } = await import('./store');

const fetchMock = vi.fn((..._args: unknown[]) => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }));
stubGlobal('fetch', fetchMock);

const ev = (id: string, text = ''): ChatEvent => ({ id, kind: 'user', text, at: 1 });
const rows = (chat: string, n: number) => Array.from({ length: n }, (_, i) => ev(`${chat}${i}`, chat));
const emit = (m: ServerMessage) => es.last!.onmessage!({ data: JSON.stringify(m), lastEventId: '' });
const init = (chat: string, events: ChatEvent[], earlier?: number) =>
  emit({
    type: 'init',
    state: { ...getState(), session: { ...getState().session, id: chat }, events, pending: [], earlier },
  });
const chat = (id: string, running = false) => ({ id, sessionId: `s-${id}`, cwd: '/w/repo', running }) as LiveChat;
const live = (...ids: string[]) => emit({ type: 'live', chats: ids.map((id) => chat(id)) });
const view = (id: string) => send({ type: 'view', id });
const ids = () => getState().events.map((e) => e.id);
const seenPosts = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/sessions/seen'));

function walk(n: number) {
  const all = Array.from({ length: n }, (_, i) => `c${i}`);
  live(...all);
  init('c0', rows('c0', 2));
  for (const c of all.slice(1)) {
    view(c);
    init(c, rows(c, 2));
  }
}

beforeEach(() => {
  switchedMac();
  connect();
  fetchMock.mockClear();
});

describe('server of another version', () => {
  it('reloads once on another protocol, then says so in the chat', () => {
    const reload = vi.fn();
    const stored = new Map<string, string>();
    stubGlobal('location', { reload });
    stubGlobal('sessionStorage', {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
    });
    stubGlobal('__PROTOCOL__', 'mine');
    const initFrom = (protocol: string) =>
      emit({
        type: 'init',
        state: { ...getState(), session: { ...getState().session, id: 'c0' }, events: [], pending: [] },
        protocol,
      });
    initFrom('mine');
    expect(reload).not.toHaveBeenCalled();
    initFrom('theirs');
    expect(reload).toHaveBeenCalledTimes(1);
    initFrom('theirs');
    expect(reload).toHaveBeenCalledTimes(1);
    expect((getState().events.at(-1) as { text?: string } | undefined)?.text).toContain('another AgentView version');
    initFrom('mine');
    expect((getState().events.at(-1) as { text?: string } | undefined)?.text ?? '').not.toContain(
      'another AgentView version',
    );
    for (const k of ['location', 'sessionStorage', '__PROTOCOL__']) delete (globalThis as Record<string, unknown>)[k];
  });
});

describe('session cache', () => {
  it('keeps 8 chats: the ninth stored evicts the first', () => {
    walk(10);
    view('c0');
    expect(ids()).toEqual(['c90', 'c91']);
    walk(10);
    view('c1');
    expect(ids()).toEqual(['c10', 'c11']);
  });

  it('stores the last 150 events with the rest counted as earlier', () => {
    live('a', 'b');
    init('a', rows('a', 400), 50);
    view('b');
    init('b', rows('b', 1));
    view('a');
    expect(getState().events).toHaveLength(ROW_WINDOW);
    expect(getState().earlier).toBe(300);
  });

  it('never stores one chat rows under another before init', () => {
    live('a', 'b', 'c');
    init('a', rows('a', 2));
    view('b');
    init('b', rows('b', 3));
    view('a');
    view('c');
    init('c', rows('c', 1));
    view('b');
    expect(ids()).toEqual(['b0', 'b1', 'b2']);
  });

  it('drops a live event before init, since it may belong to the chat just left', () => {
    live('a', 'b');
    init('a', rows('a', 2));
    view('b');
    init('b', rows('b', 1));
    view('a');
    emit({ type: 'event', event: ev('late') });
    expect(ids()).toEqual(['a0', 'a1']);
    view('b');
    expect(ids()).toEqual(['b0']);
    init('b', rows('b', 1));
    view('a');
    expect(ids()).toEqual(['a0', 'a1']);
  });

  it('stores a stale init under its own chat', () => {
    live('a', 'b', 'c');
    init('a', rows('a', 2));
    view('b');
    init('b', rows('b', 1));
    view('a');
    init('b', rows('b', 2));
    view('c');
    view('b');
    expect(ids()).toEqual(['b0', 'b1']);
  });
});

describe('markSeen', () => {
  it('keeps the local time after a failed POST, also when a chat finishes', async () => {
    emit({ type: 'live', chats: [chat('a', true)] });
    init('a', rows('a', 1));
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('down')));
    emit({ type: 'live', chats: [chat('a')] });
    await Promise.resolve();
    expect(getState().seen['s-a']).toBeGreaterThan(0);
    expect(seenPosts()).toHaveLength(1);
  });

  it('sends a command to the chat it names, not the one on screen', () => {
    live('a', 'b');
    init('a', rows('a', 1));
    view('b');
    send({ type: 'retry' }, 'b');
    const cmds = fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.includes('/api/cmd'));
    expect(cmds[0]).toContain('chat=a');
    expect(cmds[1]).toContain('chat=b');
  });
});
