import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { waitFor } from '../../../testing.js';
import * as registry from '../agent/registry.js';
import { Runs } from '../session/build/runs.js';

const mocks = { runs: new Runs() };
const realRegistry = { ...registry };

// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  './listing.js': { ...(await import('./listing.js')) },
  '../agent/claude/sessions/pins.js': { ...(await import('../agent/claude/sessions/pins.js')) },
  '../session/build/subChats.js': { ...(await import('../session/build/subChats.js')) },
  '../session/build/spawned.js': { ...(await import('../session/build/spawned.js')) },
  './watchFiles.js': { ...(await import('./watchFiles.js')) },
  '../agent/registry.js': { ...(await import('../agent/registry.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
});
vi.mock('./listing.js', () => ({
  runs: mocks.runs,
  broadcastLive: vi.fn(),
  learning: { later: vi.fn(), forget: vi.fn() },
  seenRunning: () => false,
  summaryOf: vi.fn(),
}));
vi.mock('../agent/claude/sessions/pins.js', () => ({ removeChat: vi.fn() }));
const linkSubChat = vi.fn(async () => ({}));
const latest: Record<string, string> = {};
vi.mock('../session/build/subChats.js', () => ({
  linkSubChat,
  latestOf: async (id: string) => latest[id] ?? id,
  rootOf: async (id: string) => id,
  groupOf: async (id: string) => [id],
}));
const linkSpawned = vi.fn(async () => ({}));
vi.mock('../session/build/spawned.js', () => ({ linkSpawned, spawnedOf: async () => [] }));
vi.mock('./watchFiles.js', () => ({
  watchFiles: () => ({
    close() {
      /* nothing to stop */
    },
  }),
}));
vi.mock('../agent/registry.js', () => {
  const real = realRegistry;
  return {
    ...real,
    provider: (id: Parameters<typeof real.provider>[0]) => ({
      ...real.provider(id),
      verifyLimits: async () => undefined,
    }),
  };
});

const { ClaudeDriver } = await import('../agent/claude/driver.js');
const { CodexDriver } = await import('../agent/codex/driver.js');
const { removeChat } = await import('../agent/claude/sessions/pins.js');
const { markLimited } = await import('../agent/claude/accounts.js');
const { UNATTENDED_INSTRUCTION } = await import('../session/prompts.js');
const { jobRepo } = await import('../workspace/testRepo.js');
const { approveBuilds, buildChat, chatTool, createChat, endRun, jobChat, openSaved, pendingSpawns, reviewJob } =
  await import('./chats.js');
await import('../session/session.js');
const { PROJECT, live } = await import('./state.js');

// The value, or a failed test when it is missing.
function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error('expected a value');
  return v;
}
const chatOf = (id: string) => must(live.get(id)).chat;

const unattended = (chat: { driver: unknown }) => (chat.driver as { unattended: boolean }).unattended;

beforeEach(() => {
  vi.spyOn(ClaudeDriver.prototype, 'start').mockImplementation(() => undefined);
  vi.spyOn(CodexDriver.prototype, 'start').mockImplementation(() => undefined);
  for (const r of mocks.runs.list().slice()) mocks.runs.end(r.id, 'test');
});

describe('openSaved', () => {
  it('opens the live latest sub-chat for any session of its chat', async () => {
    const chat = await createChat('/tmp', 'sub-2');
    latest['root-1'] = 'sub-2';
    expect(await openSaved('root-1')).toBe(chat);
  });
});

describe('jobChat', () => {
  it('opens an unattended claude chat in the worktree and records a job run', async () => {
    const id = await jobChat({
      op: 'job',
      cwd: '/tmp',
      title: 'Fix the test',
      prompt: 'Fix it',
      jobId: 'j1',
      branch: 'jobs/fix-1',
      repo: '/r',
      paseo: true,
    });
    const run = must(mocks.runs.list().find((r) => r.state !== 'done'));
    expect(run).toMatchObject({
      kind: 'job',
      chatId: id,
      title: 'Fix the test',
      jobId: 'j1',
      branch: 'jobs/fix-1',
      repo: '/r',
      worktree: '/tmp',
      paseo: true,
      provider: 'claude',
    });
    const chat = chatOf(id);
    expect(unattended(chat)).toBe(true);
    expect(chat.title).toBe('Fix the test');
    await waitFor(() =>
      expect(chat.state.events.find((e) => e.kind === 'user')).toMatchObject({
        text: `Fix it\n\n${UNATTENDED_INSTRUCTION}`,
      }),
    );
  });

  it("opens the chat and run on the job's provider", async () => {
    const id = await jobChat({
      op: 'job',
      cwd: '/tmp',
      title: 'Fix',
      prompt: 'Fix it',
      jobId: 'j4',
      branch: 'jobs/fix-4',
      repo: '/r',
      paseo: false,
      provider: 'codex',
      account: 'alt',
    });
    const chat = chatOf(id);
    expect(chat.driver.provider).toBe('codex');
    expect(unattended(chat)).toBe(true);
    expect(mocks.runs.list().find((r) => r.chatId === id)).toMatchObject({ provider: 'codex', jobId: 'j4' });
  });

  it("starts the CLI on the job's account and stays on it at the usage limit", async () => {
    const started: string[] = [];
    vi.spyOn(ClaudeDriver.prototype, 'start').mockImplementation(function (this: InstanceType<typeof ClaudeDriver>) {
      started.push(this.account);
    });
    const switched = vi.spyOn(ClaudeDriver.prototype, 'setAccount');
    try {
      const picked = chatOf(
        await jobChat({
          op: 'job',
          cwd: '/tmp',
          title: 'Fix',
          prompt: 'Fix it',
          jobId: 'j2',
          branch: 'jobs/fix-2',
          repo: '/r',
          paseo: false,
          account: 'alt',
        }),
      ).driver as InstanceType<typeof ClaudeDriver>;
      expect(started[0]).toBe('alt');
      expect(picked.limitHit(Date.now() + 60_000)).toBeNull();
      expect(picked.account).toBe('alt');
      expect(switched).not.toHaveBeenCalled();
      const auto = chatOf(
        await jobChat({
          op: 'job',
          cwd: '/tmp',
          title: 'Fix',
          prompt: 'Fix it',
          jobId: 'j3',
          branch: 'jobs/fix-3',
          repo: '/r',
          paseo: false,
        }),
      ).driver as InstanceType<typeof ClaudeDriver>;
      expect((auto as unknown as { pinned: boolean }).pinned).toBe(false);
    } finally {
      switched.mockRestore();
      markLimited('alt', 0);
    }
  });

  it('a chat reopened on a session with an open job run comes back unattended, one without does not', async () => {
    const id = mocks.runs.start({
      kind: 'job',
      sessionId: 'sess-1',
      chatId: 'old',
      title: 't',
      what: 'w',
      provider: 'claude',
    });
    const reopened = await createChat('/tmp', 'sess-1');
    expect(unattended(reopened)).toBe(true);
    expect(mocks.runs.get(id)?.chatId).toBe(reopened.id);
    expect(unattended(await createChat('/tmp', 'sess-2'))).toBe(false);
    mocks.runs.end(id, 'done');
    expect(unattended(await createChat('/tmp', 'sess-1'))).toBe(false);
  });
});

describe('createChat', () => {
  it('saves a sub-chat link the chat reports', async () => {
    const chat = await createChat('/tmp');
    chat.onSubChat('b', 'a', 'build');
    expect(linkSubChat).toHaveBeenCalledWith('b', 'a', 'build');
  });
});

describe('chatTool', () => {
  it('refuses run_code and job writes from an unattended Codex chat, as on Claude', async () => {
    for (const choice of ['codex', 'claude'] as const) {
      const chat = await createChat('/tmp', undefined, '', false, choice, true);
      expect(await chatTool(chat, 'run_code', { code: '1' })).toBe('An unattended chat cannot run code.');
      expect(await chatTool(chat, 'data_write', { table: 'jobs', fields: { prompt: 'x' } })).toBe(
        'An unattended chat cannot create or change jobs.',
      );
    }
  });
});

describe('buildChat', () => {
  it('links the build chat to the calling chat once its first session id is set', async () => {
    linkSpawned.mockClear();
    const id = await buildChat(PROJECT, '/build a small thing', 'parent-1');
    const chat = chatOf(id);
    chat.setSession({ sessionId: 'child-1' });
    chat.setSession({ sessionId: 'child-2' });
    expect<unknown>(linkSpawned.mock.calls).toEqual([['child-1', 'parent-1']]);
    expect(pendingSpawns.has(id)).toBe(false);
  });

  it('approves the paused builds the calling chat started and leaves the others', async () => {
    const mine = chatOf(await buildChat(PROJECT, '/build a small thing', 'approver'));
    const other = chatOf(await buildChat(PROJECT, '/build a small thing', 'someone-else'));
    for (const c of [mine, other]) {
      const run = mocks.runs.buildFor(c.id);
      if (run) mocks.runs.update(run.id, { state: 'paused', why: 'Approve the spec: Build all' });
    }
    const resumed = vi.spyOn(mine, 'runControl');
    const untouched = vi.spyOn(other, 'runControl');
    expect(await approveBuilds('approver')).toStartWith('Approved: ');
    expect<unknown>(resumed.mock.calls).toEqual([[mocks.runs.buildFor(mine.id)?.id, 'resume']]);
    expect(untouched).not.toHaveBeenCalled();
    expect(await approveBuilds('nobody')).toBe('This chat has no open build to approve.');
  });

  it('records nothing for a build without a calling chat', async () => {
    linkSpawned.mockClear();
    const chat = chatOf(await buildChat(PROJECT, '/build a small thing'));
    chat.setSession({ sessionId: 'child-3' });
    expect(linkSpawned).not.toHaveBeenCalled();
  });

  it('does not start a spec build over the weekly cap', async () => {
    const { saveSample } = await import('../usage/store.js');
    saveSample('codex', { rate_limits: { seven_day: { utilization: 96, resets_at: null } } });
    const parent = await createChat(PROJECT, undefined, '', false, 'codex');
    parent.setSession({ sessionId: 'capped-parent' });
    const before = live.size;
    await expect(buildChat(PROJECT, '/build .claude/specs/x.md', 'capped-parent')).rejects.toThrow(
      'weekly usage is 96%, and builds stop at 95%',
    );
    expect(live.size).toBe(before);
    saveSample('codex', {}, Date.now() + 1);
  });

  it("starts the build chat on the calling chat's provider", async () => {
    const parent = await createChat(PROJECT, undefined, '', false, 'codex');
    parent.setSession({ sessionId: 'codex-parent' });
    const chat = chatOf(await buildChat(PROJECT, '/build a small thing', 'codex-parent'));
    expect(chat.driver.provider).toBe('codex');
  });
});

describe('reviewJob', () => {
  async function jobRun() {
    const fx = jobRepo();
    const chat = await createChat(fx.dir);
    const { repo, worktree, branch } = fx.run;
    const id = mocks.runs.start({
      kind: 'job',
      sessionId: 's1',
      chatId: chat.id,
      title: 't',
      what: 'w',
      provider: 'claude',
      repo,
      worktree,
      branch,
    });
    return { fx, chat, id, run: must(mocks.runs.get(id)) };
  }

  it('closes the chat, keeps it in Sessions, removes the worktree and ends an empty run as No changes', async () => {
    const { fx, chat, id, run } = await jobRun();
    for (const id of [...live.keys()]) if (id !== chat.id) live.delete(id);
    await reviewJob(chat, id, false);
    expect(run).toMatchObject({ state: 'done', why: 'No changes' });
    expect(removeChat).not.toHaveBeenCalled();
    expect(live.has(chat.id)).toBe(false);
    expect([...live.values()].map((l) => l.chat.cwd)).toEqual([fx.repo]);
    expect(existsSync(fx.dir)).toBe(false);
    rmSync(fx.root, { recursive: true, force: true });
  });

  it('ends a run with a PR only while it waits for review', async () => {
    const { fx, id } = await jobRun();
    expect(() => endRun(id, 'PR opened', 'https://example.test/pr/1')).toThrow('not waiting for review');
    mocks.runs.update(id, { review: 'pending' });
    endRun(id, 'PR opened', 'https://example.test/pr/1');
    expect(mocks.runs.get(id)).toMatchObject({ state: 'done', pr: 'https://example.test/pr/1' });
    rmSync(fx.root, { recursive: true, force: true });
  });

  it('keeps the chat of an empty run whose turn failed', async () => {
    const { fx, chat, id, run } = await jobRun();
    await reviewJob(chat, id, true);
    expect(run).toMatchObject({ state: 'done', why: 'Failed' });
    expect([live.has(chat.id), existsSync(fx.dir)]).toEqual([true, true]);
    rmSync(fx.root, { recursive: true, force: true });
  });

  it('pauses a run with a new file for review and flags it as needing you', async () => {
    const { fx, chat, id, run } = await jobRun();
    writeFileSync(path.join(fx.dir, 'new.txt'), 'x\n');
    await reviewJob(chat, id, false);
    expect(run).toMatchObject({ state: 'paused', why: 'Ready for review', review: 'pending', needsYou: true });
    expect(live.has(chat.id)).toBe(true);
    rmSync(fx.root, { recursive: true, force: true });
  });
});
