import { afterAll, afterEach, beforeEach, describe, expect, it, setSystemTime, vi } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { waitFor } from '../../../testing.js';
import * as registry from '../agent/registry.js';
import { Runs } from '../session/build/runs.js';
import type { ChatEvent, StartHow } from '../../../shared/protocol.js';
import * as files from '../workspace/files.js';

const mocks = { runs: new Runs() };
const realRegistry = { ...registry };

// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  './listing.js': { ...(await import('./listing.js')) },
  '../agent/claude/sessions/pins.js': { ...(await import('../agent/claude/sessions/pins.js')) },
  '../agent/subChats.js': { ...(await import('../agent/subChats.js')) },
  '../agent/spawned.js': { ...(await import('../agent/spawned.js')) },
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
vi.mock('../agent/subChats.js', () => ({
  linkSubChat,
  listLinks: async () => ({}),
  latestOf: async (id: string) => latest[id] ?? id,
  rootOf: async (id: string) => id,
  groupOf: async (id: string) => [id],
}));
const linkSpawned = vi.fn(async () => ({}));
const linkSide = vi.fn(async () => ({}));
vi.mock('../agent/spawned.js', () => ({ linkSide, linkSpawned, spawnedOf: async () => [] }));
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
const { markLimited } = await import('../agent/claude/accounts.js');
const { jobRepo, withoutPaseo } = await import('../workspace/testRepo.js');
withoutPaseo();
const { buildChat, chatTool, closeChat, createChat, jobChat, newInFolder, openSaved, reviewJob, subtask } =
  await import('./chats.js');
const { savedChat } = await import('../agent/allChats.js');
const { newChatInfo } = await import('./start/how.js');
const { command } = await import('./commands.js');
await import('../session/session.js');
const { PROJECT, live } = await import('./state.js');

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

describe('newInFolder', () => {
  let allowed: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    allowed = vi.spyOn(files, 'allowedFolder').mockReturnValue(true);
  });
  afterEach(() => allowed.mockRestore());
  const ask = (id?: string) =>
    newInFolder({ op: 'new', cwd: PROJECT, from: '', text: 'What is due?', ...(id && { id }) });

  it('answers a repeated Ask with the chat it already started, also for two at once', async () => {
    const [first, second] = await Promise.all([ask('ask-1'), ask('ask-1')]);
    expect(second).toBe(first);
    expect(await ask('ask-1')).toBe(first);
    expect(chatOf(first).state.events.filter((e) => e.kind === 'user')).toHaveLength(1);
    expect(await ask('ask-2')).not.toBe(first);
  });

  it('starts it as you chose, and as the last chat in that folder where you did not', async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'start-'));
    const start = async (how: StartHow) =>
      chatOf(await newInFolder({ op: 'new', cwd, from: '', text: 'Go', id: randomUUID(), how }));
    const first = await start({ mode: 'default', start: 'plan', review: true, style: 'Explanatory', effort: 'high' });
    const works = { permissionMode: 'plan', review: true, outputStyle: 'Explanatory', effort: 'high' };
    expect(first.state.session).toMatchObject(works);
    expect(first.mode.own).toBe('default');
    const second = await start({ start: 'now', effort: 'none' });
    expect(second.state.session).toMatchObject({ ...works, permissionMode: 'default' });
    expect((await newChatInfo(cwd)).how).toEqual({
      mode: 'default',
      start: 'now',
      review: true,
      style: 'Explanatory',
      effort: 'high',
    });
  });

  it('works in the project itself when you chose that', async () => {
    const { repo } = jobRepo();
    const start = async (place: 'project' | 'copy') =>
      chatOf(await newInFolder({ op: 'new', cwd: repo, from: '', text: 'Go', id: randomUUID(), how: { place } }));
    expect((await start('project')).tree).toBeNull();
    expect((await start('copy')).tree).not.toBeNull();
    expect(await newChatInfo(repo)).toMatchObject({ copies: true, branch: 'main' });
  });

  it('starts a build on Codex as you chose too', async () => {
    const { repo } = jobRepo();
    const start = async (how: StartHow, text = 'Fix the list') =>
      chatOf(await newInFolder({ op: 'new', cwd: repo, from: '', text, id: randomUUID(), provider: 'codex', how }));
    const chosen = { mode: 'default', review: true, style: 'Explanatory', effort: 'high' };
    const works = { permissionMode: 'default', review: true, effort: 'high' };
    const own = await start({ ...chosen, start: 'build', place: 'copy' });
    expect(own.state.session).toMatchObject(works);
    expect(own.tree?.own).toBe(true);
    expect((await newChatInfo(repo)).how).toEqual({ ...chosen, start: 'build', place: 'copy' });
    const shared = await start({ place: 'project' });
    expect(shared.state.session).toMatchObject(works);
    expect([shared.cwd, shared.tree]).toEqual([repo, null]);
    // A build has to write its spec, so Plan first does not hold a typed one back.
    expect((await start({ start: 'plan' }, '/build Fix the list')).state.session.permissionMode).toBe('default');
  });

  it('starts a chat for each Ask without an id', async () => {
    expect(await ask()).not.toBe(await ask());
  });
});

describe('reviewing each turn', () => {
  const review = (chat: { state: { events: { kind: string; id: string }[] } }) =>
    must(chat.state.events.filter((e) => e.kind === 'review').at(-1));

  it('is still on after a restart, and undoes the changes from before it', async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'review-'));
    const [done, cut] = ['done.txt', 'cut.txt'].map((f) => path.join(cwd, f));
    writeFileSync(done, 'old\n');
    writeFileSync(cut, 'old\n');
    const sessionId = randomUUID();
    const before = await createChat(cwd);
    before.setReview(true);
    before.setSession({ sessionId });
    before.captureEdit(done);
    writeFileSync(done, 'new\n');
    before.review.finish();
    // The restart comes while the next turn works.
    before.captureEdit(cut);
    writeFileSync(cut, 'new\n');
    before.close();
    live.delete(before.id);

    const after = await createChat(cwd, sessionId);
    expect(after.state.session.review).toBe(true);
    after.review.act(review(before).id, 'undo');
    after.review.act(review(after).id, 'undo');
    const cards = () => after.state.events.filter((e) => e.kind === 'review');
    await waitFor(() => expect(cards().map((e) => e.result)).toEqual(['Undid 1', 'Undid 1']));
    expect([done, cut].map((f) => readFileSync(f, 'utf8'))).toEqual(['old\n', 'old\n']);
    after.close();
    live.delete(after.id);

    const again = await createChat(cwd, sessionId);
    expect(again.state.events).toMatchObject([
      { kind: 'review', result: 'Undid 1' },
      { kind: 'review', result: 'Undid 1' },
    ]);
  });

  describe('and bringing undone changes back', () => {
    const DAY = 86_400_000;
    afterEach(() => setSystemTime());

    // A chat whose turn changed one file in two places and made another, all undone, and the server started again.
    const undoneChat = async () => {
      const cwd = mkdtempSync(path.join(os.tmpdir(), 'review-'));
      const [prices, made] = ['prices.txt', 'made.txt'].map((f) => path.join(cwd, f));
      const read = () => [prices, made].map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : null));
      writeFileSync(prices, 'one\nsame\ntwo\n');
      const sessionId = randomUUID();
      const first = await createChat(cwd);
      first.setReview(true);
      first.setSession({ sessionId });
      first.captureEdit(prices);
      first.captureEdit(made);
      writeFileSync(prices, 'ONE\nsame\nTWO\n');
      writeFileSync(made, 'made\n');
      first.review.finish();
      const { id } = review(first);
      first.review.act(id, 'undo', 'prices.txt', 0);
      first.review.act(id, 'undo', 'prices.txt', 1);
      first.review.act(id, 'undo', 'made.txt');
      await first.review.changedSince(id);
      expect(read()).toEqual(['one\nsame\ntwo\n', null]);
      first.close();
      live.delete(first.id);
      const chat = await createChat(cwd, sessionId);
      return { chat, id, prices, read, card: () => review(chat) };
    };

    it('works after a restart', async () => {
      const { chat, id, read, card } = await undoneChat();
      expect(card()).toMatchObject({ result: 'Undid 3', undoneAt: expect.any(Number) });
      expect(await chat.review.changedSince(id)).toEqual([]);
      await chat.review.bringBack(id, []);
      expect(read()).toEqual(['ONE\nsame\nTWO\n', 'made\n']);
      expect(card()).toMatchObject({ back: 3, undoneAt: undefined, files: [{ hunks: [{ state: 'kept' }, {}] }, {}] });
      expect(chat.review.bringBack(id, [])).rejects.toThrow('no undone changes');
    });

    it('names a file that changed since, and writes over it only when told to', async () => {
      const { chat, id, prices, read } = await undoneChat();
      writeFileSync(prices, 'mine\n');
      expect(await chat.review.changedSince(id)).toEqual(['prices.txt']);
      await expect(chat.review.bringBack(id, [])).rejects.toThrow('prices.txt');
      expect(read()).toEqual(['mine\n', null]);
      await chat.review.bringBack(id, ['prices.txt']);
      expect(read()).toEqual(['ONE\nsame\nTWO\n', 'made\n']);
    });

    it('takes one undo back and leaves the others undone', async () => {
      const { chat, id, prices, read, card } = await undoneChat();
      await chat.review.act(id, 'back', 'prices.txt', 1);
      expect(read()).toEqual(['one\nsame\nTWO\n', null]);
      expect(card()).toMatchObject({ files: [{ hunks: [{ state: 'undone' }, { state: undefined }] }, {}] });
      expect(card()).toMatchObject({ result: undefined, undoneAt: expect.any(Number) });
      await chat.review.act(id, 'keep', 'prices.txt', 0);
      await chat.review.act(id, 'back', 'made.txt', 0);
      expect(read()).toEqual(['ONE\nsame\nTWO\n', 'made\n']);
      expect(card()).toMatchObject({ undoneAt: undefined });
      // Undo all takes the kept one along.
      await chat.review.act(id, 'undo');
      expect(read()).toEqual(['one\nsame\ntwo\n', null]);
      expect(card()).toMatchObject({ result: 'Undid 3' });
      writeFileSync(prices, 'mine\n');
      await expect(chat.review.act(id, 'back', 'prices.txt', 0)).rejects.toThrow('prices.txt');
      expect(read()).toEqual(['mine\n', null]);
    });

    it('counts an edit between two undos as changed since', async () => {
      const { chat, prices } = await undoneChat();
      chat.captureEdit(prices);
      writeFileSync(prices, 'ONE\nsame\nTWO\n');
      chat.review.finish();
      const { id } = review(chat);
      chat.review.act(id, 'undo', 'prices.txt', 0);
      await chat.review.changedSince(id);
      writeFileSync(prices, 'one\nsame\nTWO\nmine\n');
      chat.review.act(id, 'undo', 'prices.txt', 1);
      await chat.review.changedSince(id);
      writeFileSync(prices, 'one\nsame\ntwo\nmine\n');
      expect(await chat.review.changedSince(id)).toEqual(['prices.txt']);
    });

    it('is refused after 30 days', async () => {
      const { chat, id, read } = await undoneChat();
      setSystemTime(Date.now() + 29 * DAY);
      expect(await chat.review.changedSince(id)).toEqual([]);
      setSystemTime(Date.now() + 2 * DAY);
      await expect(chat.review.bringBack(id, [])).rejects.toThrow('Too old to bring back');
      expect(read()).toEqual(['one\nsame\ntwo\n', null]);
    });
  });

  it('counts from the next message, so the turn that runs still gets its card', async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'review-'));
    const file = path.join(cwd, 'a.txt');
    const chat = await createChat(cwd);
    const edit = (text: string) => {
      chat.captureEdit(file);
      writeFileSync(file, text);
    };
    const cards = () => chat.state.events.filter((e) => e.kind === 'review').length;
    chat.setReview(true);
    chat.setSession({ running: true });
    chat.setReview(false);
    edit('one\n');
    chat.review.finish();
    expect(cards()).toBe(1);
    edit('two\n');
    chat.review.finish();
    expect(cards()).toBe(1);
  });

  it('of a copy leaves what is saved for the chat it was copied from', async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'review-'));
    const sessionId = randomUUID();
    const chat = await createChat(cwd);
    chat.setSession({ sessionId });
    chat.setReview(true);
    const copy = await createChat(cwd, sessionId, '', true);
    copy.setReview(true);
    copy.setReview(false);
    expect((await createChat(cwd, sessionId)).state.session.review).toBe(true);
  });
});

it('a chat that goes on writes as you chose', async () => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'style-'));
  const sessionId = randomUUID();
  const chat = await createChat(cwd);
  chat.setSession({ sessionId });
  chat.mode.writes('Explanatory');
  const again = await createChat(cwd, sessionId);
  expect(again.state.session).toMatchObject({ outputStyle: 'Explanatory', permissionMode: 'auto' });
  expect(again.mode.chosen).toBeNull();
});

describe('the permission mode of a chat that goes on', () => {
  // The first message of the CLI after it started again, in the mode it has by itself.
  async function goesOn(cwd: string, sessionId: string, own: string) {
    const chat = await createChat(cwd, sessionId);
    const shown = chat.state.session.permissionMode;
    const asked: string[] = [];
    const driver = chat.driver as unknown as { q: unknown; onInit(m: object): void };
    driver.q = { setPermissionMode: async (m: string) => void asked.push(m), close: () => undefined };
    driver.onInit({ session_id: sessionId, model: 'm', permissionMode: own, mcp_servers: [], tools: [] });
    await waitFor(() => expect(chat.state.session.permissionMode).toBe(asked.at(-1) ?? own));
    chat.close();
    live.delete(chat.id);
    return { shown, mode: chat.state.session.permissionMode };
  }

  async function saved(...chosen: string[]) {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'mode-'));
    const sessionId = randomUUID();
    const chat = await createChat(cwd);
    for (const mode of chosen) await chat.setPermissionMode(mode);
    chat.setSession({ sessionId });
    chat.close();
    live.delete(chat.id);
    return { cwd, sessionId };
  }

  it.each(['plan', 'default'])('stays %s after a restart and after a week', async (mode) => {
    const { cwd, sessionId } = await saved(mode);
    const kept = { shown: mode, mode };
    expect(await goesOn(cwd, sessionId, 'auto')).toEqual(kept);
    setSystemTime(Date.now() + 7 * 86_400_000);
    try {
      expect(await goesOn(cwd, sessionId, 'auto')).toEqual(kept);
      expect(await goesOn(cwd, sessionId, mode)).toEqual(kept);
    } finally {
      setSystemTime();
    }
  });

  it('is Auto where nobody chose', async () => {
    const { cwd, sessionId } = await saved();
    expect(await goesOn(cwd, sessionId, 'default')).toEqual({ shown: 'auto', mode: 'auto' });
  });

  it('knows after a restart how the chat worked before Plan', async () => {
    const { cwd, sessionId } = await saved('default', 'plan');
    expect((await createChat(cwd, sessionId)).mode.own).toBe('default');
  });
});

describe('jobChat', () => {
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

describe('going on in a new chat', () => {
  let allowed: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    allowed = vi.spyOn(files, 'allowedFolder').mockReturnValue(true);
  });
  afterEach(() => allowed.mockRestore());

  it('has everything up to the reply, is named by its first message and leaves the first chat as it is', async () => {
    const cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'go-on-')));
    const dir = path.join(process.env.CLAUDE_CONFIG_DIR ?? '', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(dir, { recursive: true });
    const sessionId = randomUUID();
    const said = ['Prices for bikes', 'Done.', 'Make it forty', 'Done.', 'Thanks', 'Any time.'];
    const ids = said.map(() => randomUUID());
    const lines = said.map((text, i) => {
      const type = i % 2 ? 'assistant' : 'user';
      const message = { role: type, content: i % 2 ? [{ type: 'text', text }] : text };
      const timestamp = new Date(1_800_000_000_000 + i * 1000).toISOString();
      const parentUuid = i ? ids[i - 1] : null;
      return JSON.stringify({ type, uuid: ids[i], parentUuid, sessionId, cwd, isSidechain: false, timestamp, message });
    });
    const saved = path.join(dir, `${sessionId}.jsonl`);
    writeFileSync(saved, `${lines.join('\n')}\n`);
    const words = (c: { state: { events: ChatEvent[] } }) =>
      c.state.events.flatMap((e) => (e.kind === 'user' || e.kind === 'assistant' || e.kind === 'system' ? e.text : []));

    const first = await createChat(cwd, sessionId, 'Bikes');
    // A reply that came while the app ran has an id of its own.
    const events = first.state.events;
    const reply = must(events.find((e) => e.kind === 'assistant'));
    reply.id = 'live-1';
    const before = [readFileSync(saved, 'utf8'), JSON.stringify(first.state)];
    const next = chatOf(await newInFolder({ op: 'new', cwd, from: first.id, upTo: 'live-1' }));
    expect(words(next)).toEqual(['Prices for bikes', 'Done.', 'New chat from here']);
    expect(next.title).toBe('');

    // Opened again before its first message it is still a chat without a name.
    const id = must(next.state.session.sessionId ?? undefined);
    closeChat(next);
    const again = await openSaved(id);
    expect([again.title, words(again).at(-1)]).toEqual(['', 'New chat from here']);

    await again.prompt('Cargo bikes instead');
    expect(again.title).toBe('Cargo bikes instead');
    await waitFor(async () => expect((await savedChat(id))?.title).toBe('Cargo bikes instead'));
    expect([readFileSync(saved, 'utf8'), JSON.stringify(first.state)]).toEqual(before);
    expect(first.title).toBe('Bikes');
    for (const d of [cwd, dir]) rmSync(d, { recursive: true, force: true });
  });
});

describe('subtask', () => {
  it('links the copy to the chat it came from', async () => {
    const parent = await createChat('/tmp', 'side-parent', 'Trip');
    parent.setSession({ sessionId: 'side-parent' });
    parent.forkAt = async () => 'side-child';
    const before = new Set(live.keys());
    subtask(parent, '/subtask What does it cost?', 'What does it cost?', 'q1');
    while (live.size === before.size) await new Promise((r) => setTimeout(r, 5));
    const id = must([...live.keys()].find((k) => !before.has(k)));
    await new Promise((r) => setTimeout(r, 5));
    expect(chatOf(id).sideOf).toBe('side-parent');
    expect(linkSide).toHaveBeenCalledWith(chatOf(id).state.session.sessionId, 'side-parent');
  });
});

describe('buildChat', () => {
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
});

describe('a worktree per chat', () => {
  const make = () => {
    const fx = jobRepo();
    process.env.AGENTVIEW_ROOTS = fx.root;
    return fx;
  };
  afterAll(() => {
    delete process.env.AGENTVIEW_ROOTS;
  });
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(ok()).toBe(true);
  };

  it('is for new chats in a git project, not for one from before, a job or a chat in a worktree', async () => {
    const { repo, dir } = make();
    const chat = await createChat(repo, undefined, 'Fix the till');
    expect(chat.tree?.repo).toBe(repo);
    expect(chat.tree?.dir).toBeUndefined();
    expect((await createChat(repo, 'from-before')).tree).toBeNull();
    expect((await createChat(repo, undefined, '', false, undefined, true)).tree).toBeNull();
    expect((await createChat(dir)).tree).toBeNull();
    // Its worktree is where its files are, also after a restart.
    chat.setSession({ sessionId: 'tree-1' });
    const made = must((await chat.tree?.ensure()) ?? undefined);
    expect(chat.codeDir).toBe(made);
    await new Promise((r) => setTimeout(r, 50));
    expect((await createChat(repo, 'tree-1')).codeDir).toBe(made);
    await until(() => chat.state.session.tree?.branch.startsWith('chat/fix-the-till') ?? false);
  });

  it('starts a build of the old loop in its own worktree, also when it is typed in a chat', async () => {
    const { repo } = make();
    const id = await newInFolder({ op: 'new', cwd: repo, from: '', provider: 'codex', text: '/build Add a till page' });
    expect(chatOf(id).cwd).toContain('/.tries/repo-add-a-till-page');
    expect(mocks.runs.buildFor(id)?.cwd).toBe(chatOf(id).cwd);

    const chat = await createChat(repo, undefined, 'Talk', false, 'codex');
    const before = new Set(live.keys());
    command(chat, { type: 'prompt', text: '/build Print labels' });
    await until(() => live.size > before.size && chat.state.events.some((e) => e.kind === 'system'));
    const copy = chatOf(must([...live.keys()].find((k) => !before.has(k))));
    expect(copy.cwd).toContain('/.tries/repo-print-labels');
    expect(mocks.runs.buildFor(chat.id)).toBeUndefined();
    expect(mocks.runs.buildFor(copy.id)).toBeDefined();
  });
});

it('starts no build of the old loop for Claude, from an unattended chat or the start_build tool', async () => {
  const chat = await createChat(PROJECT, undefined, '', false, 'claude', true);
  chat.setSession({ sessionId: 'claude-parent' });
  command(chat, { type: 'prompt', text: '/build Add a till page' });
  expect(chat.state.events.at(-1)).toMatchObject({ text: 'Builds are unavailable in this chat' });
  await expect(buildChat(PROJECT, '/build Add a till page', 'claude-parent')).rejects.toThrow('write_plan');
  expect(mocks.runs.buildFor(chat.id)).toBeUndefined();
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

  it('pauses a run with a new file for review and flags it as needing you', async () => {
    const { fx, chat, id, run } = await jobRun();
    writeFileSync(path.join(fx.dir, 'new.txt'), 'x\n');
    await reviewJob(chat, id, false);
    expect(run).toMatchObject({ state: 'paused', why: 'Ready for review', review: 'pending', needsYou: true });
    expect(live.has(chat.id)).toBe(true);
    rmSync(fx.root, { recursive: true, force: true });
  });
});
