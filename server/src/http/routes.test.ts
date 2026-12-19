import { gitEnv } from '../../../testing.js';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import type { LiveChat } from '../../../shared/protocol.js';

const mocks = {
  helperWorktrees: vi.fn(async (_id: string) => [] as Array<{ path: string; branch: string }>),
  removeHelperWorktree: vi.fn(),
  scheduleFocus: vi.fn(),
  cancelFocus: vi.fn(),
  listRepos: vi.fn(),
  isWorkspaceRepo: vi.fn(),
  createWorktree: vi.fn(),
  listSessions: vi.fn(),
  removeChat: vi.fn(),
  listBin: vi.fn(),
  listTerminals: vi.fn(),
  listLinks: vi.fn(async () => ({})),
  listSpawned: vi.fn(async () => ({})),
  groupOf: vi.fn(async (id: string) => [id]),
  restoreSession: vi.fn(),
  searchMessages: vi.fn(),
  savedEvents: vi.fn(),
  firstCommit: vi.fn(async () => null),
};

// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realSavedChat = { ...(await import('../agent/claude/sessions/savedChat.js')) };
vi.mock('../agent/claude/sessions/savedChat.js', () => ({
  savedEvents: mocks.savedEvents,
  firstCommit: mocks.firstCommit,
}));
const real = {
  '../integrations/focus.js': { ...(await import('../integrations/focus.js')) },
  '../workspace/worktrees.js': { ...(await import('../workspace/worktrees.js')) },
  '../agent/claude/sessions/sessions.js': { ...(await import('../agent/claude/sessions/sessions.js')) },
  '../agent/claude/sessions/pins.js': { ...(await import('../agent/claude/sessions/pins.js')) },
  '../agent/claude/sessions/bin.js': { ...(await import('../agent/claude/sessions/bin.js')) },
  '../session/build/subChats.js': { ...(await import('../session/build/subChats.js')) },
  '../session/build/spawned.js': { ...(await import('../session/build/spawned.js')) },
  '../session/build/nested.js': { ...(await import('../session/build/nested.js')) },
  '../session/sections.js': { ...(await import('../session/sections.js')) },
  '../agent/claude/sessions/savedChat.js': realSavedChat,
  '../agent/claude/sessions/search.js': { ...(await import('../agent/claude/sessions/search.js')) },
  '../agent/allChats.js': { ...(await import('../agent/allChats.js')) },
  '../workspace/terminal.js': { ...(await import('../workspace/terminal.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
});
vi.mock('../integrations/focus.js', () => ({ scheduleFocus: mocks.scheduleFocus, cancelFocus: mocks.cancelFocus }));
vi.mock('../workspace/worktrees.js', () => ({
  listRepos: mocks.listRepos,
  isWorkspaceRepo: mocks.isWorkspaceRepo,
  listWorktrees: vi.fn(),
  createWorktree: mocks.createWorktree,
  createFolder: vi.fn(),
  removeWorktree: vi.fn(),
  removeRunWorktree: vi.fn(),
  removeHelperWorktree: mocks.removeHelperWorktree,
  worktreeBase: async () => {
    throw new Error('paseo is not installed');
  },
}));
vi.mock('../agent/claude/sessions/sessions.js', () => ({
  listSessions: mocks.listSessions,
  savedSession: (x: unknown) => x,
  sessionInfo: vi.fn(async () => null),
  renameClaude: vi.fn(async () => false),
  fileTail: vi.fn(),
}));
vi.mock('../agent/claude/sessions/pins.js', () => ({ removeChat: mocks.removeChat, pinsRoute: vi.fn() }));
vi.mock('../agent/claude/sessions/bin.js', () => ({
  listBin: mocks.listBin,
  emptyBin: vi.fn(),
  restoreSession: mocks.restoreSession,
  helperWorktrees: mocks.helperWorktrees,
}));
const realSub = await import('../session/build/subChats.js');
const realSpawned = await import('../session/build/spawned.js');
vi.mock('../session/build/subChats.js', () => ({
  listLinks: mocks.listLinks,
  groupOf: mocks.groupOf,
  latestOf: async (id: string) => (await mocks.groupOf(id)).at(-1),
  roundOf: realSub.roundOf,
}));
vi.mock('../session/build/spawned.js', () => ({
  listSpawned: mocks.listSpawned,
  rowOf: (id: string) => mocks.groupOf(id),
  spawnedOf: async () => [],
  continuations: realSpawned.continuations,
  firstUserAfter: realSpawned.firstUserAfter,
}));
vi.mock('../session/build/nested.js', () => ({ listNests: async () => ({}), setNest: async () => true }));
vi.mock('../session/sections.js', () => ({ listSections: async () => ({}), setSection: async () => ({}) }));
vi.mock('../agent/claude/sessions/search.js', () => ({ searchMessages: mocks.searchMessages }));
vi.mock('../agent/allChats.js', () => ({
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

import { STATE_DIR } from '../config.js';
import type { Client } from './clients.js';
import type { RouteDeps } from './routes.js';
const { createRoutes } = await import('./routes.js');
const accounts = await import('../agent/claude/accounts.js');
const registry = await import('../agent/registry.js');
const store = await import('../usage/store.js');
const codexBinary = await import('../agent/codex/binary.js');

const chat = { id: 'c1', cwd: '/tmp/x' } as LiveChat;

async function call(method: string, path: string, body?: string, deps: Partial<RouteDeps> = {}) {
  const serveWeb = vi.fn(async () => null);
  const { dispatch } = createRoutes({
    chats: () => new Map([['c1', chat]]),
    lastViewed: () => 'c1',
    bySession: () => undefined,
    serveWeb,
    ...deps,
  } as unknown as RouteDeps);
  const res = await dispatch(
    new Request(new URL(path, 'http://x'), { method, body }),
    new URL(path, 'http://x'),
    '127.0.0.1',
  );
  const text = await res.text();
  return { code: res.status, text, serveWeb, json: text ? JSON.parse(text) : undefined };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.groupOf.mockImplementation(async (id: string) => [id]);
});

describe('routes', () => {
  it("removes the worktrees of a deleted chat's subagents at once", async () => {
    mocks.removeChat.mockResolvedValue({ purged: false });
    mocks.helperWorktrees.mockImplementation(async (id: string) =>
      id === 's' ? [{ path: '/r/.claude/worktrees/agent-a', branch: 'worktree-agent-a' }] : [],
    );
    await call('DELETE', '/api/sessions?id=s&archive');
    expect(mocks.removeHelperWorktree).toHaveBeenCalledWith({
      path: '/r/.claude/worktrees/agent-a',
      branch: 'worktree-agent-a',
    });
  });

  it('answers the health probe with 200, also while the agent host starts', async () => {
    const starting = { chats: () => new Map(), lastViewed: () => undefined } as unknown as Partial<RouteDeps>;
    const r = await call('GET', '/api/health', undefined, starting);
    expect(r.code).toBe(200);
    expect(r.json).toEqual({ ok: true });
    expect(r.serveWeb).not.toHaveBeenCalled();
  });

  it('picks the method key before the ANY key', async () => {
    mocks.removeChat.mockResolvedValue({ removed: true });
    mocks.listSessions.mockResolvedValue([{ sessionId: 's' }]);
    mocks.listBin.mockResolvedValue([]);
    expect((await call('DELETE', '/api/sessions?id=s')).json).toEqual({ removed: true });
    expect((await call('GET', '/api/sessions')).json).toEqual([{ sessionId: 's' }]);
    mocks.listTerminals.mockReturnValue(['t']);
    expect((await call('PUT', '/api/terms')).json).toEqual(['t']);
  });

  it('reads a hidden-folder file relative to the asked chat, not the shown one', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'file-'));
    try {
      await Bun.write(path.join(dir, '.claude/handoff/spec.md'), '# Spec\n');
      const other = { id: 'c2', cwd: dir } as LiveChat;
      const chats = () =>
        new Map([
          ['c1', chat],
          ['c2', other],
        ]);
      const r = await call('GET', '/api/file?chat=c2&path=.claude/handoff/spec.md', undefined, {
        chats,
      } as Partial<RouteDeps>);
      expect(r.code).toBe(200);
      expect(r.json).toMatchObject({ path: '.claude/handoff/spec.md', content: '# Spec\n' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

  it('answers the phone APK version from AgentView.json, null without it, and a running build', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'apk-'));
    try {
      const APK = path.join(dir, 'AgentView.apk');
      let building = false;
      const deps = { APK, apkBuilding: () => building } as Partial<RouteDeps>;
      const none = { versionCode: null, versionName: null, commit: null, building: false };
      expect((await call('GET', '/api/apk/version', undefined, deps)).json).toEqual(none);
      await Bun.write(APK, 'apk bytes');
      expect((await call('GET', '/api/apk/version', undefined, deps)).json).toEqual(none);
      await Bun.write(path.join(dir, 'AgentView.json'), '{"versionCode":5036,"versionName":"0.2.14","commit":"abc"}');
      expect((await call('GET', '/api/apk/version', undefined, deps)).json).toEqual({
        versionCode: 5036,
        versionName: '0.2.14',
        commit: 'abc',
        building: false,
      });
      building = true;
      expect((await call('GET', '/api/apk/version', undefined, deps)).json).toMatchObject({ building: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('streams the APK with its size, 404 when none is built', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'apk-'));
    try {
      const APK = path.join(dir, 'AgentView.apk');
      const deps = { APK } as Partial<RouteDeps>;
      const missing = await call('GET', '/api/app.apk', undefined, deps);
      expect(missing.code).toBe(404);
      expect(missing.json).toHaveProperty('error');
      await Bun.write(APK, 'apk bytes');
      const { dispatch } = createRoutes({ ...deps, serveWeb: async () => null } as unknown as RouteDeps);
      const res = await dispatch(new Request('http://x/api/app.apk'), new URL('http://x/api/app.apk'), '127.0.0.1');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-length')).toBe('9');
      expect(await res.text()).toBe('apk bytes');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('streams the chat of the latest sub-chat for any session of its group', async () => {
    mocks.groupOf.mockResolvedValue(['root', 'kid']);
    const openEvents = vi.fn(() => new Response(''));
    const bySession = (id: string) => (id === 'kid' ? 'c2' : undefined);
    await call('GET', '/api/events?session=root', undefined, { bySession, openEvents } as Partial<RouteDeps>);
    const [, url, id, found] = openEvents.mock.calls[0] as unknown as [Request, URL, string, boolean];
    expect([url.searchParams.get('session'), id, found]).toEqual(['kid', 'c2', true]);
  });

  it('does not delete one build while it is running', async () => {
    mocks.groupOf.mockResolvedValue(['b', 'b2']);
    mocks.removeChat.mockClear();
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
    expect(mocks.removeChat).not.toHaveBeenCalled();
    mocks.removeChat.mockResolvedValue({ purged: false });
    expect((await call('DELETE', '/api/sessions?id=b&archive&only', undefined, deps('paused'))).json).toEqual({
      purged: false,
    });
  });
  it('archives and restores every session of a sub-chat group', async () => {
    mocks.groupOf.mockResolvedValue(['root', 'kid']);
    mocks.removeChat.mockResolvedValue({ purged: false });
    const closeByUser = vi.fn();
    const live = { id: 'k' } as LiveChat;
    const bySession = (id: string) => (id === 'kid' ? live : undefined);
    expect(
      (
        await call('DELETE', '/api/sessions?id=kid&archive', undefined, {
          bySession,
          closeByUser,
        } as Partial<RouteDeps>)
      ).json,
    ).toEqual({ purged: false });
    expect(mocks.removeChat.mock.calls).toEqual([
      ['root', false],
      ['kid', false],
    ]);
    expect(closeByUser).toHaveBeenCalledWith(live);
    await call('POST', '/api/sessions/restore?id=root');
    expect(mocks.restoreSession.mock.calls).toEqual([['root'], ['kid']]);
  });

  it('returns sub-chat links with saved sessions and search hits', async () => {
    mocks.listSessions.mockResolvedValue([
      { sessionId: 'root', lastModified: 1, summary: 'Root', cwd: '/r' },
      { sessionId: 'kid', lastModified: 2, summary: 'Kid', cwd: '/r' },
    ]);
    mocks.listBin.mockResolvedValue([]);
    mocks.listLinks.mockResolvedValue({ kid: { parent: 'root', via: 'build', at: 5 } });
    mocks.listSpawned.mockResolvedValue({ kid: { parent: 'other', kind: 'build', at: 6 } });
    expect((await call('GET', '/api/sessions')).json).toEqual([
      {
        sessionId: 'kid',
        title: 'Kid',
        lastModified: 2,
        summary: 'Kid',
        cwd: '/r',
        parentId: 'root',
        via: 'build',
        startedAt: 5,
        spawnedBy: 'other',
      },
      { sessionId: 'root', title: 'Root', lastModified: 1, summary: 'Root', cwd: '/r' },
    ]);
    mocks.listSpawned.mockResolvedValue({});
    mocks.searchMessages.mockResolvedValue([
      { sessionId: 'kid', role: 'user', text: 'x', at: '' },
      { sessionId: 'root', role: 'user', text: 'y', at: '' },
    ]);
    expect((await call('GET', '/api/sessions/search?q=x')).json).toEqual([
      { sessionId: 'kid', role: 'user', text: 'x', at: '', title: 'Kid', cwd: '/r', parentId: 'root' },
      { sessionId: 'root', role: 'user', text: 'y', at: '', title: 'Root', cwd: '/r' },
    ]);
  });

  it('lists the earlier sub-chats of a chat with their round and commit', async () => {
    mocks.groupOf.mockResolvedValue(['root', 'kid', 'now']);
    mocks.listSessions.mockResolvedValue([
      { sessionId: 'root', summary: 'Root', firstPrompt: 'Build run, task 1 of 3.', createdAt: 1, lastModified: 9 },
      { sessionId: 'kid', summary: 'Kid', firstPrompt: 'Build run, task 2 of 3.', lastModified: 19 },
    ]);
    mocks.listLinks.mockResolvedValue({
      kid: { parent: 'root', via: 'build', at: 10 },
      now: { parent: 'root', via: 'build', at: 20 },
    });
    mocks.firstCommit.mockImplementation((async (id: string) =>
      id === 'kid' ? { hash: 'a1b2c3d', subject: 'Add the store' } : null) as never);
    const rounds = [
      { n: 1, at: 8, outcome: 'done', line: 'one' },
      { n: 2, at: 18, outcome: 'done', line: 'two', sessionId: 'kid' },
    ];
    const r = await call('GET', '/api/chat/subchats?session=now', undefined, {
      runs: () => [
        { sessionId: 'root', rounds },
        { sessionId: 'other', rounds: [{ n: 9, at: 9 }] },
      ],
    } as unknown as Partial<RouteDeps>);
    expect(r.json).toEqual([
      { sessionId: 'root', title: 'Build run, task 1 of 3.', startedAt: 1, round: rounds[0] },
      {
        sessionId: 'kid',
        title: 'Build run, task 2 of 3.',
        startedAt: 10,
        round: rounds[1],
        commit: { hash: 'a1b2c3d', subject: 'Add the store' },
      },
    ]);
  });

  it('lists the builds a chat started with their state, task counts and last round', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'spawned-'));
    await Bun.write(path.join(dir, '.claude/specs/x.md'), '- [x] one\n- [ ] two\n- [ ] three\n');
    mocks.groupOf.mockImplementation(async (id: string) =>
      id === 'now' ? ['root', 'now'] : id === 'b1' ? ['b1', 'b1b'] : [id],
    );
    mocks.listSessions.mockResolvedValue([
      { sessionId: 'b1', title: 'Build one' },
      { sessionId: 'b2', title: 'Build: y' },
    ]);
    // b5's chat is gone and its run ended, so it has no row.
    mocks.listSpawned.mockResolvedValue({
      b2: { parent: 'now', kind: 'build', at: 9 },
      b1: { parent: 'root', kind: 'build', at: 5 },
      b3: { parent: 'other', kind: 'build', at: 1 },
      b4: { parent: 'now', kind: 'build', at: 12 },
      b5: { parent: 'now', kind: 'build', at: 13 },
    });
    mocks.listBin.mockResolvedValueOnce([{ sessionId: 'b4' }]);
    const runs = [
      {
        kind: 'build',
        sessionId: 'b1b',
        chatId: 'c1',
        title: 'Build: x',
        state: 'running',
        why: '',
        phase: 'task',
        spec: '.claude/specs/x.md',
        cwd: dir,
        rounds: [{ line: 'Added it' }],
        needsYou: false,
      },
      {
        kind: 'build',
        sessionId: 'b2',
        chatId: 'gone',
        title: 'Build: y',
        state: 'done',
        why: 'you stopped it',
        rounds: [],
        needsYou: false,
      },
    ];
    const r = await call('GET', '/api/chat/spawned?session=now', undefined, {
      runs: () => runs,
    } as unknown as Partial<RouteDeps>);
    mocks.listSpawned.mockResolvedValue({});
    rmSync(dir, { recursive: true });
    expect(r.json).toEqual([
      {
        chatId: 'c1',
        sessionId: 'b1',
        title: 'Build one',
        state: 'running',
        done: 1,
        total: 3,
        round: 'Added it',
        spec: `${dir}/.claude/specs/x.md`,
      },
      { sessionId: 'b2', title: 'Build: y', state: 'stopped', done: 0, total: 0 },
    ]);
  });

  it('maps a build run to the card state', async () => {
    const { buildCardState } = await import('./openRoutes.js');
    const run = (p: object) => ({ state: 'running', why: '', needsYou: false, ...p }) as never;
    expect(buildCardState(undefined)).toBe('spec');
    expect(buildCardState(run({ phase: 'spec' }))).toBe('spec');
    expect(buildCardState(run({ phase: 'task' }))).toBe('running');
    expect(buildCardState(run({ state: 'paused', why: 'Approve the spec: Build all', needsYou: true }))).toBe(
      'approval',
    );
    expect(buildCardState(run({ state: 'paused', why: 'Needs you: a task is blocked', needsYou: true }))).toBe('needs');
    expect(buildCardState(run({ state: 'paused', why: 'Paused by you' }))).toBe('paused');
    expect(buildCardState(run({ state: 'done', why: 'all tasks done' }))).toBe('done');
  });

  it("pages a saved sub-chat's events and answers 404 without a transcript", async () => {
    mocks.savedEvents.mockResolvedValue(['a', 'b', 'c', 'd'].map((id) => ({ id, kind: 'user', text: id, at: 0 })));
    expect((await call('GET', '/api/chat/subchat-events?session=kid&limit=2')).json).toEqual({
      events: [
        { id: 'c', kind: 'user', text: 'c', at: 0 },
        { id: 'd', kind: 'user', text: 'd', at: 0 },
      ],
      earlier: 2,
    });
    expect(
      (await call('GET', '/api/chat/subchat-events?session=kid&before=c&limit=5')).json.events.map(
        (e: { id: string }) => e.id,
      ),
    ).toEqual(['a', 'b']);
    expect((await call('GET', '/api/chat/subchat-events?session=kid&before=zz')).code).toBe(404);
    mocks.savedEvents.mockResolvedValue(null);
    expect((await call('GET', '/api/chat/subchat-events?session=gone')).code).toBe(404);
  });

  it('answers 404 for an unknown /api path, falls to the web fallback otherwise, and 503 for /api with no chat', async () => {
    const api = await call('GET', '/api/builds');
    expect([api.code, api.json, api.serveWeb.mock.calls.length]).toEqual([404, { error: 'Not found' }, 0]);
    const r = await call('GET', '/nope');
    expect(r.serveWeb).toHaveBeenCalled();
    expect([r.code, r.json.error]).toEqual([404, 'web client not built, run bun run dev or bun run build']);
    const none = await call('GET', '/api/git/status', undefined, { chats: () => new Map() });
    expect([none.code, none.json, none.serveWeb.mock.calls.length]).toEqual([
      503,
      { error: 'The agent host is starting' },
      0,
    ]);
    const page = await call('GET', '/', undefined, { chats: () => new Map() });
    expect(page.serveWeb).toHaveBeenCalled();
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

  it('takes a command with no chat open, so a new chat can start', async () => {
    const handleCommand = vi.fn();
    const client = { send: vi.fn(), sendRaw: vi.fn(), view: 'gone' } as unknown as Client;
    const r = await call('POST', '/api/cmd?cid=t&chat=gone', '{"type":"new_session"}', {
      chats: () => new Map(),
      lastViewed: () => '',
      streams: { get: () => client },
      handleCommand,
    });
    expect([r.code, r.json]).toEqual([200, { ok: true }]);
    expect(handleCommand).toHaveBeenCalledWith(client, { type: 'new_session' }, 'gone');
  });

  it('turns a thrown error into a 500 and a body that is not a JSON object into a 400', async () => {
    mocks.listRepos.mockRejectedValueOnce(new Error('boom'));
    const thrown = await call('GET', '/api/repos');
    expect([thrown.code, thrown.json]).toEqual([500, { error: 'boom' }]);
    for (const body of ['{bad', 'null', '[1]']) expect((await call('POST', '/api/focus', body)).code).toBe(400);
  });

  it('answers board cards with zero tokens for chats with no calls and refuses a bad card list', async () => {
    const r = await call('POST', '/api/board', JSON.stringify({ cards: [{ id: 'k', chats: ['nothing-yet'] }] }));
    expect([r.code, r.json]).toEqual([200, { k: { tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 } } }]);
    expect((await call('POST', '/api/board', JSON.stringify({ cards: [{ id: 1 }] }))).code).toBe(400);
  });

  it('logs a 500 with the route and the error', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.listRepos.mockRejectedValueOnce(new Error('disk gone'));
    await call('GET', '/api/repos');
    expect(
      logged.mock.calls.map((c) => String(c[0])).some((l) => /\[http\] GET \/api\/repos failed: disk gone$/.test(l)),
    ).toBe(true);
    logged.mockRestore();
  });

  it('logs a client error as one line with its message and first stack line', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const body = JSON.stringify({
      message: 'x is undefined',
      stack: 'TypeError: x\n    at Foo (a.js:1:2)\n    at Bar',
    });
    expect((await call('POST', '/api/client-error', body)).code).toBe(200);
    const lines = logged.mock.calls.map((c) => String(c[0]));
    logged.mockRestore();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/\[client\] x is undefined at Foo \(a\.js:1:2\)$/);
  });

  it('answers 400 with the field when a body fails its schema', async () => {
    const r = await call('POST', '/api/travel/check', '{"trip":"t","id":1,"done":true}');
    expect(r.code).toBe(400);
    expect((r.json as { error: string }).error).toContain('id');
    for (const body of ['{}', '{"type":"drop_tables"}'])
      expect((await call('POST', '/api/cmd?chat=c1', body)).code).toBe(400);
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

      it('answers 400 for an unknown account', async () => {
        mocks.isWorkspaceRepo.mockReturnValue(true);
        const r = await call(
          'POST',
          '/api/jobs/start',
          JSON.stringify({ jobId: 'j1', title: 't', repo: '/tmp/none', prompt: 'do it', account: 'x' }),
        );
        expect([r.code, r.json]).toEqual([400, { error: 'Unknown account' }]);
      });

      it('answers 400 for a picked account that is not logged in', async () => {
        mocks.isWorkspaceRepo.mockReturnValue(true);
        const logged = vi.spyOn(accounts, 'loggedInAccounts').mockReturnValue(['main']);
        const req = vi.fn(async () => 'chat9');
        const r = await call(
          'POST',
          '/api/jobs/start',
          JSON.stringify({ jobId: 'j1', title: 't', repo: '/tmp/none', prompt: 'do it', account: 'alt' }),
          { host: { req }, runs: () => [] } as unknown as Partial<RouteDeps>,
        );
        logged.mockRestore();
        expect([r.code, r.json]).toEqual([400, { error: 'Account not logged in' }]);
        expect(req).not.toHaveBeenCalled();
      });

      it('answers 400 for a repo that is not a workspace repo', async () => {
        mocks.isWorkspaceRepo.mockReturnValue(false);
        const r = await start();
        expect([r.code, r.json]).toEqual([400, { error: 'Not a workspace repo' }]);
      });

      it('answers 409 while the job has an open run', async () => {
        mocks.isWorkspaceRepo.mockReturnValue(true);
        const r = await start({
          runs: () => [{ kind: 'job', jobId: 'j1', state: 'running' }],
        } as unknown as Partial<RouteDeps>);
        expect([r.code, r.json]).toEqual([409, { error: 'The last run is still open' }]);
      });

      it('makes a jobs/ git worktree and starts the job op', async () => {
        const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'jobs-')));
        const repo = path.join(root, 'repo');
        execFileSync('git', ['init', '-q', '-b', 'main', repo], { env: gitEnv() });
        execFileSync(
          'git',
          ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'],
          { env: gitEnv() },
        );
        mocks.isWorkspaceRepo.mockReturnValue(true);
        const req = vi.fn(async () => 'chat9');
        const r = await start({ host: { req }, runs: () => [] } as unknown as Partial<RouteDeps>, repo);
        expect(r.json.chatId).toBe('chat9');
        expect(r.json.branch).toMatch(/^jobs\/fix-the-flaky-test-\d{8}$/);
        const dir = path.join(root, '.tries', `repo-${r.json.branch.split('/')[1]}`);
        expect(existsSync(dir)).toBe(true);
        expect(execFileSync('git', ['-C', dir, 'branch', '--show-current'], { env: gitEnv() }).toString().trim()).toBe(
          r.json.branch,
        );
        expect(req).toHaveBeenCalledWith({
          op: 'job',
          cwd: dir,
          title: 'Fix the flaky test',
          prompt: 'do it',
          jobId: 'j1',
          branch: r.json.branch,
          repo,
          paseo: false,
        });
        vi.spyOn(accounts, 'loggedInAccounts').mockReturnValueOnce(['main', 'alt']);
        const picked = await call(
          'POST',
          '/api/jobs/start',
          JSON.stringify({ jobId: 'j2', title: 'Other job', repo, prompt: 'do it', account: 'alt' }),
          { host: { req }, runs: () => [] } as unknown as Partial<RouteDeps>,
        );
        expect(req).toHaveBeenLastCalledWith(expect.objectContaining({ jobId: 'j2', account: 'alt' }));
        expect(picked.json.chatId).toBe('chat9');
        await call(
          'POST',
          '/api/jobs/start',
          JSON.stringify({ jobId: 'j3', title: 'Codex job', repo, prompt: 'do it', provider: 'codex' }),
          { host: { req }, runs: () => [] } as unknown as Partial<RouteDeps>,
        );
        expect(req).toHaveBeenLastCalledWith(expect.objectContaining({ jobId: 'j3', provider: 'codex' }));
        expect(
          (
            await call(
              'POST',
              '/api/jobs/start',
              JSON.stringify({ jobId: 'j4', repo, prompt: 'do it', provider: 'gpt' }),
            )
          ).code,
        ).toBe(400);
        rmSync(root, { recursive: true, force: true });
      });
    });
  });

  it('rejects a bad agents count for helper advice', async () => {
    expect((await call('GET', '/api/helpers?agents=0')).code).toBe(400);
    expect((await call('GET', '/api/helpers?agents=1&provider=gpt')).code).toBe(400);
  });

  it('computes helper advice from the samples of the chat provider and account', async () => {
    const now = Date.now();
    const at = new Date(now + 3 * 3600_000).toISOString();
    store.saveSample('alt', { rate_limits: { five_hour: { utilization: 20, resets_at: at } } }, now);
    store.saveSample('codex', { rate_limits: { five_hour: { utilization: 70, resets_at: at } } }, now);
    const chats: Record<string, 'claude' | 'codex' | 'openrouter'> = { cl: 'claude', cx: 'codex', or: 'openrouter' };
    const of = vi.spyOn(registry, 'providerOf').mockImplementation((id) => chats[id ?? ''] ?? 'claude');
    const acct = vi.spyOn(accounts, 'chatAccount').mockImplementation((id) => (id === 'cl' ? 'alt' : undefined));
    const why = async (q: string) => (await call('GET', `/api/helpers?agents=1&${q}`)).json.why as string;
    const r = {
      claude: await why('chat=cl'),
      codex: await why('chat=cx'),
      byProvider: await why('provider=codex'),
      openrouter: await call('GET', '/api/helpers?agents=1&chat=or'),
    };
    of.mockRestore();
    acct.mockRestore();
    store.closeStore();
    for (const f of ['usage.db', 'usage.db-wal', 'usage.db-shm']) rmSync(path.join(STATE_DIR, f), { force: true });
    expect(r.claude).toStartWith('Claude Account 2 5-hour 20%');
    expect(r.codex).toStartWith('Codex 5-hour 70%');
    expect(r.byProvider).toStartWith('Codex 5-hour 70%');
    expect(r.openrouter.json).toEqual({ helpers: 0, why: 'no helper agents on this provider' });
  });

  it('serves and toggles connectors through the chat provider strategy', async () => {
    const chats: Record<string, 'claude' | 'codex' | 'openrouter'> = { cx: 'codex', or: 'openrouter' };
    const of = vi.spyOn(registry, 'providerOf').mockImplementation((id) => chats[id ?? ''] ?? 'claude');
    const groups = [
      { label: 'ChatGPT apps', connectors: [{ id: 'gh', name: 'GitHub', status: 'connected', enabled: true }] },
    ];
    const codex = registry.provider('codex').connectors;
    if (!codex) throw new Error('codex has no connectors');
    const list = vi.spyOn(codex, 'list').mockResolvedValue(groups as never);
    const toggle = vi.spyOn(codex, 'toggle').mockResolvedValue(true);
    const r = {
      codex: await call('GET', '/api/mcp/connectors?chat=cx&refresh=1'),
      openrouter: await call('GET', '/api/mcp/connectors?chat=or'),
      bad: await call('GET', '/api/mcp/connectors?provider=gpt'),
      toggled: await call('POST', '/api/mcp/connectors?chat=cx', JSON.stringify({ id: 'gh', enabled: false })),
      noId: await call('POST', '/api/mcp/connectors?chat=cx', JSON.stringify({ enabled: false })),
      orToggle: await call('POST', '/api/mcp/connectors?chat=or', JSON.stringify({ id: 'x', enabled: true })),
    };
    const calls = { list: list.mock.calls, toggle: toggle.mock.calls };
    of.mockRestore();
    list.mockRestore();
    toggle.mockRestore();
    expect(r.codex.json).toEqual(groups);
    expect(calls.list).toEqual([[true]]);
    expect(r.openrouter.json).toEqual([]);
    expect(r.bad.code).toBe(400);
    expect(r.toggled.json).toEqual({ ok: true });
    expect(calls.toggle).toEqual([['gh', false]]);
    expect(r.noId.code).toBe(400);
    expect(r.orToggle.json).toEqual({ ok: false });
  });

  it('serves the usage report for logged-in accounts', async () => {
    const logged = vi.spyOn(accounts, 'loggedInAccounts').mockReturnValue(['main']);
    const codex = vi.spyOn(codexBinary, 'codexSignedIn').mockResolvedValue(false);
    const r = await call('GET', '/api/usage?days=3');
    const bad = await call('GET', '/api/usage?days=0');
    logged.mockRestore();
    codex.mockRestore();
    expect(r.code).toBe(200);
    expect(
      r.json.accounts.map((a: { account: string; name: string; days: unknown[] }) => [
        a.account,
        a.name,
        a.days.length,
      ]),
    ).toEqual([['main', 'Personal', 3]]);
    expect(bad.code).toBe(400);
  });

  it('restarts with force, now, full and timeout and reports what the restart waits on', async () => {
    const waiting = { restarting: true, waitingOn: [{ id: 'c1', title: 'Fix', why: 'turn running' }] };
    const restart = vi.fn(async () => waiting);
    const plain = await call('POST', '/api/restart', undefined, { restart });
    await call('POST', '/api/restart?force', undefined, { restart });
    await call('POST', '/api/restart?now', undefined, { restart });
    await call('POST', '/api/restart?full&timeout=5', undefined, { restart });
    const bad = await call('POST', '/api/restart?timeout=121', undefined, { restart });
    expect(plain.json).toEqual(waiting);
    expect<unknown>(restart.mock.calls).toEqual([
      [false, false, undefined],
      [true, true, undefined],
      [true, true, undefined],
      [false, true, 300_000],
    ]);
    expect(bad.code).toBe(400);
  });

  it('maps GET and DELETE /api/restart to the host status and cancel ops', async () => {
    const req = vi.fn(async (r: { op: string }) =>
      r.op === 'restart_status' ? { restarting: true, waitingOn: [] } : { restarting: false },
    );
    const status = await call('GET', '/api/restart', undefined, { host: { req } as unknown as RouteDeps['host'] });
    const cancel = await call('DELETE', '/api/restart', undefined, { host: { req } as unknown as RouteDeps['host'] });
    expect(status.json).toEqual({ restarting: true, waitingOn: [] });
    expect(cancel.json).toEqual({ restarting: false });
    expect(req.mock.calls.map(([r]) => r)).toEqual([{ op: 'restart_status' }, { op: 'restart_cancel' }]);
  });
});
