import { mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import type { ChatRun, LiveChat, SavedSession } from '../../../shared/protocol.js';

const mocks = {
  helperWorktrees: vi.fn(async (_id: string) => [] as Array<{ path: string; branch: string }>),
  removeHelperWorktree: vi.fn(),
  listRepos: vi.fn(),
  isWorkspaceRepo: vi.fn(),
  createWorktree: vi.fn(),
  listSessions: vi.fn(),
  archiveChats: vi.fn(async (ids: string[]) => ids),
  listBin: vi.fn(),
  listTerminals: vi.fn(),
  listLinks: vi.fn(async (): Promise<object> => ({})),
  listSpawned: vi.fn(async () => ({})),
  groupOf: vi.fn(async (id: string) => [id]),
  restoreSessions: vi.fn(),
  searchMessages: vi.fn(),
  savedEvents: vi.fn(),
  firstCommit: vi.fn(async () => null),
  savedOutput: vi.fn(async (_id: string): Promise<string | null> => null),
};

// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realSavedChat = { ...(await import('../agent/claude/sessions/savedChat.js')) };
vi.mock('../agent/claude/sessions/savedChat.js', () => ({
  savedEvents: mocks.savedEvents,
  firstCommit: mocks.firstCommit,
  savedOutput: mocks.savedOutput,
}));
const realAllChats = { ...(await import('../agent/allChats.js')) };
const real = {
  '../workspace/worktrees.js': { ...(await import('../workspace/worktrees.js')) },
  '../agent/claude/sessions/sessions.js': { ...(await import('../agent/claude/sessions/sessions.js')) },
  '../agent/claude/sessions/pins.js': { ...(await import('../agent/claude/sessions/pins.js')) },
  '../agent/claude/sessions/bin.js': { ...(await import('../agent/claude/sessions/bin.js')) },
  '../agent/subChats.js': { ...(await import('../agent/subChats.js')) },
  '../agent/spawned.js': { ...(await import('../agent/spawned.js')) },
  '../agent/claude/sessions/savedChat.js': realSavedChat,
  '../agent/claude/sessions/search.js': {
    ...(await import('../agent/claude/sessions/search.js')),
  },
  '../agent/allChats.js': realAllChats,
  '../workspace/terminal.js': { ...(await import('../workspace/terminal.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
});
vi.mock('../workspace/worktrees.js', () => ({
  listRepos: mocks.listRepos,
  isWorkspaceRepo: mocks.isWorkspaceRepo,
  listWorktrees: vi.fn(),
  createWorktree: mocks.createWorktree,
  removeWorktree: vi.fn(),
  removeRunWorktree: vi.fn(),
  removeHelperWorktree: mocks.removeHelperWorktree,
}));
vi.mock('../agent/claude/sessions/sessions.js', () => ({
  listSessions: mocks.listSessions,
  savedSession: (x: unknown) => x,
  sessionInfo: vi.fn(async () => null),
  renameClaude: vi.fn(async () => false),
  fileTail: vi.fn(),
}));
vi.mock('../agent/archive.js', () => ({ archiveChats: mocks.archiveChats }));
vi.mock('../agent/claude/sessions/pins.js', () => ({ pinsRoute: vi.fn() }));
vi.mock('../agent/claude/sessions/bin.js', () => ({
  listBin: mocks.listBin,
  binnedIds: async () => new Set<string>(),
  restoreSessions: mocks.restoreSessions,
  helperWorktrees: mocks.helperWorktrees,
}));
const realSub = await import('../agent/subChats.js');
const realSpawned = await import('../agent/spawned.js');
vi.mock('../agent/subChats.js', () => ({
  listLinks: mocks.listLinks,
  groupOf: mocks.groupOf,
  latestOf: async (id: string) => (await mocks.groupOf(id)).at(-1),
  roundOf: realSub.roundOf,
}));
vi.mock('../agent/spawned.js', () => ({
  listSpawned: mocks.listSpawned,
  listSides: async () => ({}),
  rowOf: (id: string) => mocks.groupOf(id),
  spawnedOf: async () => [],
  continuations: realSpawned.continuations,
  firstUserAfter: realSpawned.firstUserAfter,
}));
vi.mock('../agent/claude/sessions/search.js', () => ({ searchMessages: mocks.searchMessages }));
vi.mock('../agent/allChats.js', () => ({
  ...realAllChats,
  searchAll: (words: string[]) => mocks.searchMessages(words),
  listAll: async () => (await mocks.listSessions()).map((s: { summary: string }) => ({ title: s.summary, ...s })),
  markMissing: <T>(list: T[]) => list,
  otherChats: async () => [],
  renameChat: vi.fn(async () => false),
  savedChat: vi.fn(async () => null),
  searchChats: vi.fn(),
}));
vi.mock('../workspace/terminal.js', () => ({
  listTerminals: mocks.listTerminals,
  createTerminal: vi.fn(),
  closeTerminal: vi.fn(),
}));

import type { RouteDeps } from './routes.js';
const { createRoutes } = await import('./routes.js');

const chat = { id: 'c1', cwd: '/tmp/x' } as LiveChat;

async function call(method: string, path: string, body?: string, deps: Partial<RouteDeps> = {}) {
  const { dispatch } = createRoutes({
    chats: () => new Map([['c1', chat]]),
    lastViewed: () => 'c1',
    bySession: () => undefined,
    ...deps,
  } as unknown as RouteDeps);
  const res = await dispatch(
    new Request(new URL(path, 'http://x'), { method, body }),
    new URL(path, 'http://x'),
    '127.0.0.1',
  );
  const text = await res.text();
  return { code: res.status, text, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : undefined };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.groupOf.mockImplementation(async (id: string) => [id]);
});

describe('routes', () => {
  it('reads the whole output of a step, also from before a /clear, and answers when it is gone', async () => {
    mocks.groupOf.mockImplementation(async () => ['s0', 's1']);
    mocks.savedOutput.mockImplementation(async (id: string) => (id === 's0' ? 'all of it' : null));
    expect(await call('GET', '/api/chat/output?chat=s1&id=t1')).toMatchObject({
      code: 200,
      json: { text: 'all of it' },
    });
    mocks.savedOutput.mockImplementation(async () => null);
    expect(await call('GET', '/api/chat/output?chat=s1&id=t1')).toMatchObject({ code: 200, json: { text: null } });
  });

  it("removes the worktrees of a deleted chat's subagents at once, and stops its build", async () => {
    mocks.helperWorktrees.mockImplementation(async (id: string) =>
      id === 's' ? [{ path: '/r/.claude/worktrees/agent-a', branch: 'worktree-agent-a' }] : [],
    );
    const req = vi.fn(async () => undefined);
    await call('DELETE', '/api/sessions?id=s&archive', undefined, {
      runs: () => [{ id: 'b', engine: true, state: 'running', sessionId: 's' }] as ChatRun[],
      host: { req, notify: () => undefined } as unknown as RouteDeps['host'],
    });
    expect(req).toHaveBeenCalledWith({ op: 'build_stop', run: 'b' });
    expect(mocks.removeHelperWorktree).toHaveBeenCalledWith({
      path: '/r/.claude/worktrees/agent-a',
      branch: 'worktree-agent-a',
    });
  });

  it('names the chats with unmerged work instead of deleting, and says why one could not be deleted', async () => {
    const chat = { sessionId: 's', title: 'Shop' };
    const answers = [
      { unmerged: [chat], failed: [] },
      { unmerged: [], failed: [{ ...chat, why: 'codex is busy' }] },
      { unmerged: [], failed: [] },
    ];
    const req = vi.fn(async () => answers.shift());
    const deps = { host: { req, notify: () => undefined } as unknown as RouteDeps['host'] };
    const asked = await call('DELETE', '/api/sessions/bin', undefined, deps);
    expect(asked).toMatchObject({ code: 409, json: { unmerged: [chat] } });
    const failing = await call('DELETE', '/api/sessions/bin?unmerged=1', undefined, deps);
    expect(failing).toMatchObject({ code: 409, json: { error: 'Could not delete Shop: codex is busy' } });
    expect((await call('DELETE', '/api/sessions?id=s&purge', undefined, deps)).code).toBe(200);
    expect(req.mock.calls.map(([r]: unknown[]) => r)).toEqual([
      { op: 'delete', unmerged: false },
      { op: 'delete', unmerged: true },
      { op: 'delete', sessions: ['s'], unmerged: false },
    ]);
  });

  it('restores the chats it can and says why one stays archived', async () => {
    mocks.listBin.mockResolvedValue([{ sessionId: 'b', title: 'Shop' }]);
    mocks.restoreSessions.mockImplementation(async ([id]: string[]) => {
      if (id === 'b') throw new Error('the disk is full');
    });
    const notify = vi.fn();
    const deps = {
      host: {
        req: async () => undefined,
        notify,
      } as unknown as RouteDeps['host'],
    };
    const body = JSON.stringify({ op: 'restore', ids: ['a', 'b', 'c'] });
    expect(await call('POST', '/api/sessions/bin', body, deps)).toMatchObject({
      code: 409,
      json: {
        error: 'Could not restore Shop: the disk is full',
        failed: [{ sessionId: 'b', title: 'Shop', why: 'the disk is full' }],
      },
    });
    expect(notify.mock.calls.map(([n]) => n.sessions)).toEqual([['a'], ['c']]);
    mocks.restoreSessions.mockReset();
  });

  it('never deletes every archived chat when no chat is named', async () => {
    const req = vi.fn();
    const deps = {
      host: { req, notify: () => undefined } as unknown as RouteDeps['host'],
    };
    expect((await call('POST', '/api/sessions/bin', JSON.stringify({ op: 'delete', ids: [] }), deps)).code).toBe(400);
    expect((await call('POST', '/api/sessions/bin', JSON.stringify({ op: 'delete' }), deps)).code).toBe(400);
    expect(req).not.toHaveBeenCalled();
  });

  it('marks the row of a sub-chat as unread, tells the host and lists the mark on the row only', async () => {
    mocks.groupOf.mockResolvedValue(['row-1', 'sub-1']);
    mocks.listSessions.mockResolvedValue([
      { sessionId: 'row-1', summary: 'Row', lastModified: 1 },
      { sessionId: 'sub-1', summary: 'Sub', lastModified: 2 },
      { sessionId: 'other', summary: 'Other', lastModified: 3 },
    ]);
    mocks.listBin.mockResolvedValue([]);
    mocks.listLinks.mockResolvedValue({ 'sub-1': { parent: 'row-1', via: 'clear', at: 1 } });
    const notify = vi.fn();
    const host = { req: async () => undefined, notify } as unknown as RouteDeps['host'];
    const unseen = async () =>
      ((await call('GET', '/api/sessions')).json as SavedSession[]).filter((x) => x.unseen).map((x) => x.sessionId);
    expect((await call('POST', '/api/sessions/seen?id=sub-1&unread=1', undefined, { host })).code).toBe(200);
    expect(notify).toHaveBeenCalledWith({ op: 'seen', row: 'row-1' });
    expect(await unseen()).toEqual(['row-1']);
    await call('POST', '/api/sessions/seen?id=sub-1', undefined, { host });
    expect(await unseen()).toEqual([]);
  });

  it('tells the host when a chat is pinned or muted, and not when the lists are read', async () => {
    const notify = vi.fn();
    const host = { req: async () => undefined, notify } as unknown as RouteDeps['host'];
    await call('GET', '/api/sessions/mutes', undefined, { host });
    expect(notify).not.toHaveBeenCalled();
    await call('POST', '/api/sessions/mutes?id=row-1', undefined, { host });
    expect((await call('GET', '/api/sessions/mutes', undefined, { host })).json).toEqual(['row-1']);
    await call('DELETE', '/api/sessions/mutes?id=row-1', undefined, { host });
    expect(notify.mock.calls).toEqual([[{ op: 'pins' }], [{ op: 'pins' }]]);
  });

  it('refuses a file save whose mtime is older than the file on disk', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'file-'));
    try {
      await Bun.write(path.join(dir, 'a.txt'), 'one');
      const chats = () => new Map([['c1', { id: 'c1', cwd: dir } as LiveChat]]);
      const read = await call('GET', '/api/file?path=a.txt', undefined, { chats } as Partial<RouteDeps>);
      const { mtime } = read.json as { mtime: number };
      expect(mtime).toBeGreaterThan(0);
      utimesSync(path.join(dir, 'a.txt'), new Date(), new Date(mtime + 5000));
      const stale = await call('PUT', `/api/file?path=a.txt&mtime=${mtime}`, 'two', { chats } as Partial<RouteDeps>);
      expect(stale.code).toBe(409);
      expect(readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('one');
      const forced = await call('PUT', `/api/file?path=a.txt&mtime=${mtime}&force=1`, 'two', {
        chats,
      } as Partial<RouteDeps>);
      expect(forced.code).toBe(200);
      expect((forced.json as { mtime: number }).mtime).toBeGreaterThan(0);
      expect(readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('two');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not delete one build while it is running', async () => {
    mocks.groupOf.mockResolvedValue(['b', 'b2']);
    mocks.archiveChats.mockClear();
    const closeByUser = vi.fn();
    const deps = (state: string) =>
      ({
        bySession: (id: string) => (id === 'b2' ? 'chat' : undefined),
        closeByUser,
        runs: () => [{ kind: 'build', state, chatId: 'chat' }],
      }) as unknown as Partial<RouteDeps>;
    const r = await call('DELETE', '/api/sessions?id=b&archive&only', undefined, deps('running'));
    expect(r.code).toBe(409);
    expect(r.json).toEqual({ error: 'This build is running. Stop it first.' });
    expect(closeByUser).not.toHaveBeenCalled();
    expect(mocks.archiveChats).not.toHaveBeenCalled();
    expect((await call('DELETE', '/api/sessions?id=b&archive&only', undefined, deps('paused'))).json).toEqual({
      purged: false,
    });
  });

  it('refuses a git or file write from a chat that is gone and keeps the fallback for reads', async () => {
    const away = { chats: () => new Map([['c1', { id: 'c1', cwd: '/nonexistent-agentview-test' }]]) };
    const gone = { error: 'That chat is gone, reopen it' };
    for (const [method, url] of [
      ['POST', '/api/git/reset?chat=old'],
      ['POST', '/api/gh/pr?chat=old'],
      ['PUT', '/api/file?chat=old&path=a.ts'],
      ['POST', '/api/fs/delete?chat=old'],
    ]) {
      const r = await call(method, url, '{}', away as Partial<RouteDeps>);
      expect([r.code, r.json]).toEqual([404, gone]);
    }
    const known = await call('POST', '/api/git/reset?chat=c1', '{}', away as Partial<RouteDeps>);
    expect(known.json).not.toEqual(gone);
    const read = await call('GET', '/api/file?chat=old&path=a.ts', undefined, away as Partial<RouteDeps>);
    expect(read.json).not.toEqual(gone);
    const unnamed = await call('POST', '/api/git/reset', '{}', away as Partial<RouteDeps>);
    expect(unnamed.json).not.toEqual(gone);
  });

  it('POST /api/ts takes a completion entry without data', async () => {
    const entry = { name: 'x' };
    const body = JSON.stringify({ path: 'a.txt', text: '', op: 'completionDetails', pos: 0, entry });
    // Past the body check, which answers 400; the chat's folder does not exist.
    expect((await call('POST', '/api/ts?chat=c1', body)).code).not.toBe(400);
  });

  describe('POST /api/jobs/start', () => {
    const start = (deps: Partial<RouteDeps> = {}, repo = '/tmp/none') =>
      call(
        'POST',
        '/api/jobs/start',
        JSON.stringify({ jobId: 'j1', title: 'Fix the flaky test', repo, prompt: 'do it' }),
        deps,
      );

    describe('with a repo', () => {
      beforeEach(() => {
        mocks.createWorktree.mockRejectedValue(new Error('paseo is not installed'));
      });

      it('answers 409 while the job has an open run', async () => {
        mocks.isWorkspaceRepo.mockReturnValue(true);
        const r = await start({
          runs: () => [{ kind: 'job', jobId: 'j1', state: 'running' }],
        } as unknown as Partial<RouteDeps>);
        expect([r.code, r.json]).toEqual([409, { error: 'The last run is still open' }]);
      });
    });
  });
});
