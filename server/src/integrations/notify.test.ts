import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { promises as realFs } from 'node:fs';
import { advanceTimersByTimeAsync, stubGlobal, unstubAllGlobals, waitFor } from '../../../testing.js';

const files = { observe: '', tmp: '' };
vi.mock('node:fs/promises', () => ({
  ...realFs,
  readFile: vi.fn(async () => {
    if (!files.observe) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return files.observe;
  }),
  mkdir: vi.fn(async () => undefined),
  writeFile: vi.fn(async (_p: string, data: string) => void (files.tmp = data)),
  rename: vi.fn(async () => void (files.observe = files.tmp)),
}));
const { notifyAway, notifyStall, pushNtfy, stallBody, stallReason, stallWatch, watched } = await import('./notify.js');

describe('pushNtfy', () => {
  const sent = vi.fn(async () => new Response(''));
  beforeEach(() => {
    stubGlobal('fetch', sent);
    delete process.env.AGENTVIEW_NTFY;
    files.observe = '';
  });
  afterEach(() => {
    unstubAllGlobals();
    sent.mockClear();
  });

  it('posts title, body and a click link to the topic from the environment', async () => {
    process.env.AGENTVIEW_NTFY = 'my topic';
    expect(await pushNtfy('Claude finished in repo', 'Fix the thing', 'Done', 'http://localhost:5173/?chat=c1')).toBe(
      true,
    );
    expect(sent).toHaveBeenCalledWith('https://ntfy.sh/my%20topic', {
      method: 'POST',
      headers: { Title: 'Claude finished in repo', Click: 'http://localhost:5173/?chat=c1' },
      body: 'Fix the thing\nDone',
      signal: expect.any(AbortSignal),
    });
  });

  it('takes a full URL from observe.json and encodes non-ASCII titles', async () => {
    files.observe = JSON.stringify({ ntfy: 'https://ntfy.example.com/agents' });
    await pushNtfy('Claude needs you in café', '', 'Allow?', 'http://x');
    const [url, init] = sent.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://ntfy.example.com/agents');
    expect((init.headers as Record<string, string>).Title).toBe(
      `=?UTF-8?B?${Buffer.from('Claude needs you in café').toString('base64')}?=`,
    );
    expect(init.body).toBe('Allow?');
  });

  it('counts a timeout and a network error as failed', async () => {
    files.observe = '{"ntfy":"topic"}';
    sent.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    expect(await pushNtfy('t', 's', 'b', 'http://x')).toBe(false);
    sent.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await pushNtfy('t', 's', 'b', 'http://x')).toBe(false);
  });

  it('sends nothing without a topic', async () => {
    files.observe = '{"repos":{}}';
    expect(await pushNtfy('t', 's', 'b', 'http://x')).toBe(false);
    expect(files.observe).toBe('{"repos":{}}');
    expect(sent).not.toHaveBeenCalled();
  });

  it('sends nothing when the topic is off', async () => {
    files.observe = '{"ntfy":"off"}';
    expect(await pushNtfy('t', 's', 'b', 'http://x')).toBe(false);
    expect(sent).not.toHaveBeenCalled();
  });
});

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

  it('forgets a chat that stopped running', () => {
    const onStall = vi.fn();
    const w = stallWatch(onStall);
    w.seen('a', true);
    vi.advanceTimersByTime(5 * 60_000);
    expect(w.seen('a', false)).toBe(false);
    vi.advanceTimersByTime(10 * 60_000);
    expect(onStall).not.toHaveBeenCalled();
  });
});

describe('watched', () => {
  it('watches a running chat and one waiting on a request', () => {
    expect(watched({ session: { running: true }, pending: [] })).toBe(true);
    expect(watched({ session: { running: false }, pending: [{}] })).toBe(true);
    expect(watched({ session: { running: false }, pending: [] })).toBe(false);
  });
});

describe('notifyAway', () => {
  const sent = vi.fn(async () => new Response(''));
  beforeEach(() => {
    vi.useFakeTimers();
    stubGlobal('fetch', sent);
    process.env.AGENTVIEW_NTFY = 'topic';
  });
  afterEach(() => {
    vi.useRealTimers();
    unstubAllGlobals();
    delete process.env.AGENTVIEW_NTFY;
    sent.mockClear();
  });

  it('sends a needs-you push 5 s after a finished push', async () => {
    const chat = { id: 'c1', cwd: '/x/repo', title: 'T' } as any;
    const away = () => chat;
    notifyAway({ type: 'event', event: { kind: 'result', text: 'Done' } } as any, away);
    vi.advanceTimersByTime(5_000);
    notifyAway({ type: 'pending', request: { id: 'p1', kind: 'permission', title: 'Allow?' } } as any, away);
    await advanceTimersByTimeAsync(0);
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it('skips the ntfy push while a desktop client is active', async () => {
    const chat = { id: 'c1', cwd: '/x/repo', title: 'T' } as any;
    notifyAway(
      { type: 'event', event: { kind: 'result', text: 'Done' } } as any,
      () => chat,
      () => true,
    );
    await advanceTimersByTimeAsync(0);
    expect(sent).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    notifyAway(
      { type: 'event', event: { kind: 'result', text: 'Done again' } } as any,
      () => chat,
      () => false,
    );
    await advanceTimersByTimeAsync(0);
    expect(sent).toHaveBeenCalledTimes(1);
  });
});

describe('stallReason', () => {
  const now = 100 * 60_000;

  it('names the pending request first', () => {
    expect(stallReason({ ask: 'Permission: Bash', openTool: { name: 'Bash', since: 0 } }, 0, now)).toBe(
      'Waiting for your approval: Permission: Bash',
    );
  });

  it('names an open tool call with its whole minutes', () => {
    expect(stallReason({ openTool: { name: 'Bash', since: now - 12.9 * 60_000 } }, 0, now)).toBe(
      'Running Bash for 12 minutes',
    );
  });

  it('counts whole minutes since the last event otherwise', () => {
    expect(stallReason({}, now - 10.5 * 60_000, now)).toBe('No output for 10 minutes');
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

  it('reports a build waiting for approval without stopping it', () => {
    const build = { stalled: vi.fn() };
    expect(stallBody({ ...quiet, ask: 'Permission: Bash' }, undefined, build)).toBe(
      'Waiting for your approval: Permission: Bash',
    );
    expect(build.stalled).not.toHaveBeenCalled();
  });

  it('names the open tool of a plain chat', () => {
    expect(stallBody(quiet, { name: 'Bash', since: Date.now() - 20 * 60_000 })).toBe('Running Bash for 20 minutes');
  });
});

describe('notifyStall', () => {
  const sent = vi.fn(async () => new Response(''));
  const chat = { id: 'c1', provider: 'claude', cwd: '/w/repo', title: 'Fix it' } as never;
  beforeEach(() => {
    stubGlobal('fetch', sent);
    process.env.AGENTVIEW_NTFY = 'topic';
  });
  afterEach(() => {
    unstubAllGlobals();
    delete process.env.AGENTVIEW_NTFY;
    sent.mockClear();
  });

  it('pushes when nobody watches the chat', async () => {
    notifyStall(chat, 'No output for 10 minutes', 0, false);
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  });

  it('skips the push while the chat has a viewer or the desktop is active', async () => {
    notifyStall(chat, 'No output for 10 minutes', 1, false);
    notifyStall(chat, 'No output for 10 minutes', 0, true);
    await new Promise((r) => setTimeout(r, 30));
    expect(sent).not.toHaveBeenCalled();
  });
});
