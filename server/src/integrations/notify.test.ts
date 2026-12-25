import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { promises as realFs } from 'node:fs';
import cases from '../../../shared/fixtures/ask-words.json' with { type: 'json' };
import type { ChatRun, LiveChat, PendingPermission, ServerMessage } from '../../../shared/protocol.js';
import { advanceTimersByTimeAsync, stubGlobal, unstubAllGlobals } from '../../../testing.js';

const files = { observe: '', tmp: '' };
// Bun keeps a module mock for every later test file, so the real module goes back after this one.
const realFsModule = { ...(await import('node:fs/promises')) };
afterAll(() => vi.mock('node:fs/promises', () => realFsModule));
vi.mock('node:fs/promises', () => ({
  ...realFs,
  readFile: vi.fn(async (file: string) => {
    if (!files.observe || !file.endsWith('observe.json')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return files.observe;
  }),
  mkdir: vi.fn(async () => undefined),
  writeFile: vi.fn(async (_p: string, data: string) => {
    files.tmp = data;
  }),
  rename: vi.fn(async () => {
    files.observe = files.tmp;
  }),
}));
const { notifyAway, notifyRunEnded, notifyRunNeeds, notifyStall, stallBody, stallWatch } = await import('./notify.js');
const ntfy = await import('../../../shared/node/ntfy.js');

describe('stallWatch', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reports a running chat once after 10 quiet minutes and clears it on the next message', () => {
    const onStall = vi.fn();
    const w = stallWatch(onStall);
    w.seen('a', true);
    w.seen('b', false);
    vi.advanceTimersByTime(9 * 60_000);
    expect(onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2 * 60_000);
    expect(onStall).toHaveBeenCalledTimes(1);
    expect(onStall).toHaveBeenCalledWith('a');
    expect(w.stalled('a')).toBe(true);
    vi.advanceTimersByTime(30 * 60_000);
    expect(onStall).toHaveBeenCalledTimes(1);
    expect(w.seen('a', true)).toBe(true);
    expect(w.stalled('a')).toBe(false);
    vi.advanceTimersByTime(9 * 60_000);
    expect(onStall).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * 60_000);
    expect(onStall).toHaveBeenCalledTimes(2);
  });

  it('uses a shorter limit for the chats the limit function names', () => {
    const onStall = vi.fn();
    const w = stallWatch(onStall, 60_000, (id) => (id === 'build' ? 8 * 60_000 : 15 * 60_000));
    w.seen('build', true);
    w.seen('chat', true);
    vi.advanceTimersByTime(9 * 60_000);
    expect(onStall.mock.calls).toEqual([['build']]);
  });
});

describe('notifyAway', () => {
  const sent = vi.fn(async () => new Response(''));
  beforeEach(() => {
    vi.useFakeTimers();
    stubGlobal('fetch', sent);
    files.observe = '{"ntfyServer":"https://ntfy.test"}';
    process.env.AGENTVIEW_NTFY = 'https://ntfy.test/t';
  });
  afterEach(() => {
    vi.useRealTimers();
    unstubAllGlobals();
    delete process.env.AGENTVIEW_NTFY;
    sent.mockClear();
  });

  it('skips the ntfy push while a desktop client is active', async () => {
    const chat = { id: 'c1', cwd: '/x/repo', title: 'T' } as LiveChat;
    notifyAway(
      { type: 'event', event: { kind: 'result', text: 'Done' } } as ServerMessage,
      () => chat,
      () => true,
    );
    await advanceTimersByTimeAsync(0);
    expect(sent).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    notifyAway(
      { type: 'event', event: { kind: 'result', text: 'Done again' } } as ServerMessage,
      () => chat,
      () => false,
    );
    await advanceTimersByTimeAsync(0);
    expect(sent).toHaveBeenCalledTimes(1);
  });
});

describe('stallBody', () => {
  const quiet = { lastActive: Date.now() - 11 * 60_000 };

  it('stops and retries a quiet build step', () => {
    const build = { stalled: vi.fn() };
    expect(stallBody(quiet, undefined, build)).toBe(
      'No output for 11 minutes; the build step was stopped and is retried',
    );
    expect(build.stalled).toHaveBeenCalledTimes(1);
  });
});

describe('notifyStall', () => {
  const sent = vi.fn(async () => new Response(''));
  const chat = { id: 'c1', provider: 'claude', cwd: '/w/repo', title: 'Fix it' } as never;
  beforeEach(() => {
    stubGlobal('fetch', sent);
    process.env.AGENTVIEW_NTFY = 'https://ntfy.test/t';
  });
  afterEach(() => {
    unstubAllGlobals();
    delete process.env.AGENTVIEW_NTFY;
    sent.mockClear();
  });

  it('skips the push while the chat has a viewer or the desktop is active', async () => {
    notifyStall(chat, 'No output for 10 minutes', 1, false);
    notifyStall(chat, 'No output for 10 minutes', 0, true);
    await new Promise((r) => setTimeout(r, 30));
    expect(sent).not.toHaveBeenCalled();
  });
});

describe('what a chat push says', () => {
  const chat = { id: 'c9', sessionId: 's9', provider: 'claude', cwd: '/w/repo', title: 'Fix it' } as LiveChat;
  const target = { type: 'chat', id: 'c9' } as const;
  const push = vi.spyOn(ntfy, 'pushNtfy');
  beforeEach(() => push.mockImplementation(async () => true));
  afterEach(() => push.mockReset());
  afterAll(() => push.mockRestore());
  // The mutes are read before a push goes out.
  const last = async () => {
    await Bun.sleep(5);
    return [push.mock.lastCall?.[0], push.mock.lastCall?.[5]];
  };
  const end = (id: string, more: Partial<LiveChat> = {}) =>
    notifyAway({ type: 'event', event: { id, kind: 'result', text: 'Out.', isError: false, at: 7 } }, () => ({
      ...chat,
      id,
      ...more,
    }));

  it('says needs you with the whole request', async () => {
    const request = {
      id: 'p1',
      kind: 'permission' as const,
      toolName: 'Bash',
      title: 'Run ls',
      input: { command: 'ls' },
      canAlwaysAllow: false,
    };
    notifyAway({ type: 'pending', request }, () => chat);
    expect(await last()).toEqual(['Claude needs you in repo', { kind: 'needs', target, sessionId: 's9', request }]);
  });

  it('asks with the shared question and what it is about', async () => {
    for (const c of cases) {
      notifyAway({ type: 'pending', request: c.request as PendingPermission }, () => ({ ...chat, id: c.name }));
      await last();
      expect(push.mock.lastCall?.[2]).toBe(c.line);
    }
  });

  it('tells a failed turn from a finished one, and names the turn of a run', async () => {
    end('e1');
    expect(await last()).toEqual([
      'Claude finished in repo',
      { kind: 'finished', target: { type: 'chat', id: 'e1' }, sessionId: 's9', at: 7 },
    ]);
    end('e2', { failed: true });
    expect(await last()).toMatchObject([
      'Claude failed in repo',
      { kind: 'failed', target: { type: 'chat', id: 'e2' } },
    ]);
    end('e3', { run: { id: 'r1' } as LiveChat['run'] });
    expect((await last())[1]).toMatchObject({ kind: 'finished', inRun: true });
  });

  it('says nothing at the end of a turn while the chat waits for a command', async () => {
    end('e4', { commands: 1 });
    expect(await last()).toEqual([undefined, undefined]);
  });

  it('opens the chat of a quiet chat and of an ended run', async () => {
    notifyStall(chat, 'No output for 10 minutes', 0, false);
    expect((await last())[1]).toEqual({ kind: 'needs', target, sessionId: 's9' });
    const run = { id: 'r1', kind: 'job', chatId: 'c9', sessionId: 's9', title: 'T', why: 'Failed', endedAt: 8 };
    for (const [failed, kind] of [
      [true, 'failed'],
      [false, 'finished'],
    ] as const) {
      notifyRunEnded(run as ChatRun, 'repo', true, failed);
      expect((await last())[1]).toEqual({ kind, target, run: 'r1', sessionId: 's9', at: 8 });
    }
  });

  it('says what a stopped build needs, once', async () => {
    const rounds = [{ line: 'Which colour?' }];
    const run = { id: 'r1', kind: 'build', chatId: 'c9', sessionId: 's9', title: 'T', why: 'blocked', rounds };
    notifyRunNeeds({ ...run, asked: true } as ChatRun, chat);
    expect(await last()).toEqual(['Build needs you in repo', { kind: 'needs', target, run: 'r1', sessionId: 's9' }]);
    expect(push.mock.lastCall?.[2]).toBe('Which colour?');
    notifyRunNeeds(run as ChatRun, { ...chat, pending: 1 });
    notifyRunNeeds(run as ChatRun, { ...chat, failed: true });
    await last();
    expect(push).toHaveBeenCalledTimes(1);
  });
});
