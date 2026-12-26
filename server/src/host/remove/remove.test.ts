import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';
import { BIN_MS } from '../../../../shared/protocol.js';
import { fakeCodex } from '../../agent/codex/fakeCodex.js';
import { sh, withoutPaseo } from '../../workspace/testRepo.js';

withoutPaseo();

let home: string;
let shop: string;
let remove: typeof import('./remove.js');
let bin: typeof import('../../agent/claude/sessions/bin.js');
let archive: typeof import('../../agent/archive.js');
let made: typeof import('../../workspace/chatTree.js');
let state: typeof import('../state.js');
let all: typeof import('../../agent/allChats.js');

const id = (n: number) => `${String(n).repeat(8)}-1111-7111-8111-111111111111`;
// CHAT went on in LATER after /clear, and its build ran TASK. SIDE was copied from it and is in use.
const [CHAT, LATER, TASK, SIDE, CODEX, ROUTER] = [1, 2, 3, 4, 5, 6].map(id);
const BUILD = 'aaaaaaaa-0000-4000-8000-000000000001';
const WEEK_AGO = () => Date.now() - BIN_MS - 1000;
const slug = (dir: string) => dir.replace(/[^a-zA-Z0-9]/g, '-');
const at = (rel: string) => path.join(home, rel);

function file(rel: string, data: unknown) {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof data === 'string' ? data : `${JSON.stringify(data)}\n`);
}

function claude(chat: string, text = 'Hello', cwd = shop) {
  const line = { type: 'user', uuid: chat, sessionId: chat, cwd, message: { role: 'user', content: text } };
  const dir = `.claude/projects/${slug(cwd)}`;
  file(`${dir}/${chat}.jsonl`, { ...line, timestamp: new Date().toISOString() });
  file(`${dir}/${chat}/subagents/agent-1.jsonl`, '{}\n');
}

const router = (chat: string) =>
  file(`.mekk/openrouter-private/chats/${chat}.json`, {
    info: { sessionId: chat, cwd: shop, title: 'Router', provider: 'openrouter', gitBranch: null, lastModified: 1 },
    events: [],
    messages: [],
  });

// Every file under home that has one of these in its name or its text.
function traces(...ids: string[]) {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (ids.some((x) => e.name.includes(x))) found.push(path.relative(home, full));
      else if (e.isDirectory()) walk(full);
      else if (e.isFile() && ids.some((x) => fs.readFileSync(full, 'utf8').includes(x)))
        found.push(path.relative(home, full));
    }
  };
  walk(home);
  return found;
}

const mekk = (name: string) => JSON.parse(fs.readFileSync(at(`.mekk/${name}`), 'utf8'));
const listed = async () => (await all.listAll()).map((s) => s.sessionId);
const archivedAgo = async (chat: string, ms: number) => {
  await archive.archiveChats([chat]);
  await bin.noteInBin([chat], { deletedAt: Date.now() - ms });
};
const inBin = async (chat: string) => (await bin.listBin()).find((b) => b.sessionId === chat);

// A chat with a worktree of its own, in which it wrote a file.
async function worked(chat: string, commit = true) {
  claude(chat);
  const tree = await made.ownTree(shop, `Work of ${chat.slice(0, 4)}`);
  if (!tree) throw new Error('no worktree');
  const { dir, repo } = tree.saved;
  await made.saveTree(chat, { repo, dir });
  fs.writeFileSync(path.join(dir, `${chat.slice(0, 4)}.ts`), 'new');
  if (commit) {
    sh(dir, 'add', '.');
    sh(dir, 'commit', '-qm', 'new');
  }
  return {
    dir,
    file: path.join(dir, `${chat.slice(0, 4)}.ts`),
    branch: sh(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim(),
  };
}

beforeAll(async () => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remove-')));
  shop = at('code/shop');
  fs.mkdirSync(shop, { recursive: true });
  sh(shop, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(shop, 'a.ts'), `about ${id(9)}`);
  sh(shop, 'add', '.');
  sh(shop, 'commit', '-qm', 'init');
  stubEnv('HOME', home);
  stubEnv('CLAUDE_CONFIG_DIR', at('.claude'));
  stubEnv('AGENTVIEW_LIMITS_DIR', at('.mekk'));
  fakeCodex(home, [CODEX], { cwd: shop, at: Date.now() });

  file('.mekk/pastes/mine.png', 'x');
  file('.mekk/pastes/shared.png', 'x');
  claude(CHAT, `See ${at('.mekk/pastes/mine.png')} and ${at('.mekk/pastes/shared.png')}`);
  claude(LATER);
  claude(TASK);
  claude(SIDE, `See ${at('.mekk/pastes/shared.png')}`);
  file(`.claude/projects/${slug(shop)}/sessions-index.json`, {
    version: 1,
    entries: [CHAT, SIDE].map((sessionId) => ({ sessionId })),
  });
  file(`.claude/file-history/${CHAT}/a`, 'x');
  file(`.claude/session-env/${CHAT}/a`, 'x');
  file(`.claude/tasks/${CHAT}/a`, 'x');
  file(`.claude/todos/${CHAT}-agent-${CHAT}.json`, '[]');
  file(`.claude/debug/${CHAT}.txt`, 'x');
  file('.mekk/codex-chats.json', { [CODEX]: { cwd: shop, summary: 'Codex', lastModified: 1 } });
  router(ROUTER);
  file('.mekk/chat-providers.json', {
    [CHAT]: { provider: 'claude', runtime: 'claude-sdk' },
    [CODEX]: { provider: 'codex', runtime: 'codex-app-server' },
    [ROUTER]: { provider: 'openrouter', runtime: 'openrouter-native' },
  });
  file('.mekk/chat-accounts.json', { [CHAT]: 'main', [SIDE]: 'main' });
  file('.mekk/pins.json', [CHAT, CODEX, SIDE]);
  file('.mekk/mutes.json', [CHAT, ROUTER]);
  file('.mekk/seen.json', { [CHAT]: 1, [CODEX]: 1, [ROUTER]: 1, [SIDE]: 1 });
  file('.mekk/turn-ends.json', { [CHAT]: { at: 1 } });
  file('.mekk/summaries.json', { [CHAT]: { text: 'a', at: 1 }, [SIDE]: { text: 'b', at: 1 } });
  file('.mekk/subchats.json', { [LATER]: { parent: CHAT, via: 'clear', at: 1 } });
  file('.mekk/spawned.json', { [SIDE]: { parent: CHAT, kind: 'side', at: 1 } });
  file('.mekk/added-dirs.json', { [CHAT]: ['/x'] });
  file('.mekk/restored.json', { [CHAT]: 1 });
  file('.mekk/chat-trees.json', { [CHAT]: { repo: shop } });
  file('.mekk/later.json', [{ session: LATER, asks: 'a', until: Date.now() + 1e9 }]);
  file('.mekk/chat-modes.json', { [LATER]: { mode: 'plan', before: 'auto' } });
  file(`.mekk/reviews/${CHAT}.json`, { on: true, reviews: [] });
  file(`.mekk/reviews/${LATER}.turn.json`, { dir: shop, before: {} });
  file(`.mekk/undone/${CHAT}/r.json`, { at: Date.now(), dir: shop, files: [] });
  file('.mekk/task-sessions.json', { [TASK]: { build: BUILD, at: 1 } });
  file('.mekk/held-notifications.json', [{ run: BUILD }]);
  file('.mekk-last.json', { sessionId: CHAT, cwd: shop });
  const run = {
    id: BUILD,
    kind: 'build',
    engine: true,
    sessionId: CHAT,
    chatId: 'c',
    title: 'B',
    state: 'done',
    why: 'done',
    rounds: [],
    endedAt: Date.now(),
  };
  file('.mekk/runs.json', [run]);
  const task = { n: 1, name: 'One', step: 'done', tries: [{ start: 1, session: TASK }], after: [], commits: [] };
  file(`.mekk/builds/${BUILD}.json`, {
    id: BUILD,
    cwd: shop,
    home: shop,
    chat: CHAT,
    spec: 'a.md',
    title: 'B',
    startedAt: 1,
    provider: 'claude',
    runtime: 'claude-sdk',
    bases: {},
    build: { status: 'done', atOnce: 1, tasks: [task], check: {}, history: [] },
  });

  remove = await import('./remove.js');
  bin = await import('../../agent/claude/sessions/bin.js');
  archive = await import('../../agent/archive.js');
  made = await import('../../workspace/chatTree.js');
  state = await import('../state.js');
  all = await import('../../agent/allChats.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => state.live.clear());

describe('a delete', () => {
  it('leaves nothing of a chat, its later session and its build, and keeps a side chat that is in use', async () => {
    await archive.archiveChats([CHAT, LATER]);
    expect(await remove.deleteChats([CHAT])).toEqual({ unmerged: [], failed: [] });
    expect(traces(CHAT, LATER, TASK, BUILD)).toEqual([]);
    expect(await listed()).toContain(SIDE);
    expect(mekk('spawned.json')).toEqual({});
    expect(mekk('pins.json')).toEqual([CODEX, SIDE]);
    expect(fs.readdirSync(at('.mekk/pastes'))).toEqual(['shared.png']);
  });

  it('removes the files attached to a packed chat that was never opened', async () => {
    const chat = id(8).replace('8888', '5a5a');
    file('.mekk/pastes/packed.png', 'x');
    const text = `See ${at('.mekk/pastes/packed.png')} and ${at('.mekk/pastes/shared.png')}`;
    const line = { type: 'user', uuid: chat, sessionId: chat, cwd: shop, message: { role: 'user', content: text } };
    fs.mkdirSync(at('.mekk/transcripts/-shop'), { recursive: true });
    fs.writeFileSync(at(`.mekk/transcripts/-shop/${chat}.jsonl.gz`), Bun.gzipSync(JSON.stringify(line)));
    expect(await remove.deleteChats([chat])).toEqual({ unmerged: [], failed: [] });
    expect(traces(chat)).toEqual([]);
    expect(fs.readdirSync(at('.mekk/pastes'))).toEqual(['shared.png']);
  });

  it('leaves nothing of a Codex and an OpenRouter chat', async () => {
    await archive.archiveChats([CODEX, ROUTER]);
    expect(await remove.deleteChats([CODEX, ROUTER])).toEqual({ unmerged: [], failed: [] });
    expect(traces(ROUTER)).toEqual([]);
    // The fake Codex itself names no thread.
    expect(traces(CODEX)).toEqual([]);
  });

  it('keeps a chat in Archived with the reason when Codex refuses, and goes on at the next try', async () => {
    const chat = id(7);
    fakeCodex(home, [chat], { cwd: shop, at: Date.now() });
    file('.mekk/codex-chats.json', { [chat]: { cwd: shop, summary: 'Refused', lastModified: 1 } });
    file('codex-broken', '');
    const { failed } = await remove.deleteChats([chat]);
    expect(failed).toEqual([{ sessionId: chat, title: 'Refused', why: 'Codex: codex is busy' }]);
    expect(await inBin(chat)).toMatchObject({ title: 'Refused', failed: 'Codex: codex is busy' });
    await expect(bin.restoreSessions([chat])).rejects.toThrow('deleted already');
    fs.rmSync(at('codex-broken'));
    expect((await remove.deleteChats([chat])).failed).toEqual([]);
    expect(traces(chat)).toEqual([]);
  });

  it('names the chats with unmerged work and deletes nothing, until you say it may go', async () => {
    const [chat, other] = ['7a', '7b'].map((x) => id(8).replace('8888', x + x));
    const { dir, branch, file: written } = await worked(chat);
    claude(other);
    await archive.archiveChats([chat, other]);
    const asked = { sessionId: chat, title: 'Hello' };
    expect(await remove.unmergedOf()).toEqual([asked]);
    expect(await remove.deleteChats()).toEqual({ unmerged: [asked], failed: [] });
    expect(await inBin(other)).toBeDefined();
    expect(fs.existsSync(written)).toBe(true);
    expect(await remove.deleteChats(undefined, true)).toEqual({ unmerged: [], failed: [] });
    expect(await bin.listBin()).toEqual([]);
    expect(traces(chat, other)).toEqual([]);
    expect(fs.existsSync(dir)).toBe(false);
    expect(sh(shop, 'branch', '--list', branch)).toBe('');
    // The project itself is as it was.
    expect(sh(shop, 'status', '--porcelain')).toBe('');
    expect(fs.readdirSync(shop).sort()).toEqual(['.git', 'a.ts']);
  });

  it('removes a merged branch under its new name, and never a branch or worktree Mekk did not make', async () => {
    const [chat, other] = ['8a', '8b'].map((x) => id(8).replace('8888', x + x));
    const mine = await worked(chat);
    sh(mine.dir, 'branch', '-m', 'renamed');
    sh(shop, 'merge', '-q', '--ff-only', 'renamed');
    const theirs = await worked(other);
    sh(theirs.dir, 'switch', '-q', '-c', 'yours', 'main');
    const plain = at('code/plain');
    sh(shop, 'worktree', 'add', '-q', '-b', 'plain', plain);
    claude(other, 'Hello', plain);
    expect((await remove.deleteChats([chat, other], true)).failed).toEqual([]);
    const branches = sh(shop, 'branch', '--format=%(refname:short)').trim().split('\n').sort();
    expect(branches).toEqual(['main', 'plain', 'yours']);
    expect([mine.dir, theirs.dir, plain].map((d) => fs.existsSync(d))).toEqual([false, false, true]);
  });

  it('keeps a worktree that another chat works in, and gives it to that chat', async () => {
    const [chat, other] = ['9a', '9b'].map((x) => id(8).replace('8888', x + x));
    const { dir, file: written } = await worked(chat);
    claude(other, 'Hello', dir);
    expect(await remove.deleteChats([chat])).toEqual({ unmerged: [], failed: [] });
    expect(fs.existsSync(written)).toBe(true);
    expect(mekk('chat-trees.json')).toEqual({ [other]: { repo: shop, dir, own: true } });
    expect((await remove.deleteChats([other], true)).failed).toEqual([]);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('keeps a branch of yours that was open in the worktree when the chat was archived', async () => {
    const chat = id(8).replace('8888', '4a4a');
    const { dir } = await worked(chat);
    sh(dir, 'switch', '-q', '-c', 'mine');
    sh(dir, 'commit', '-q', '--allow-empty', '-m', 'mine');
    await archive.archiveChats([chat]);
    await made.deleteTrees([chat]);
    expect((await remove.deleteChats([chat], true)).failed).toEqual([]);
    expect(sh(shop, 'branch', '--format=%(refname:short)', '--list', 'mine', 'chat/*4a4a*').trim()).toBe('mine');
    sh(shop, 'branch', '-D', 'mine');
  });

  it("asks about a helper's commit that nobody took in, and removes its worktree", async () => {
    const chat = id(8).replace('8888', '3a3a');
    claude(chat);
    const dir = path.join(shop, '.claude/worktrees/agent-1');
    sh(shop, 'worktree', 'add', '-q', '-b', 'worktree-agent-1', dir);
    sh(dir, 'commit', '-q', '--allow-empty', '-m', 'empty');
    fs.writeFileSync(path.join(dir, 'help.ts'), 'help');
    sh(dir, 'add', '.');
    sh(dir, 'commit', '-qm', 'help');
    const meta = { worktreePath: dir, worktreeBranch: 'worktree-agent-1' };
    file(`.claude/projects/${slug(shop)}/${chat}/subagents/agent-1.meta.json`, meta);
    expect((await remove.deleteChats([chat])).unmerged).toHaveLength(1);
    expect((await remove.deleteChats([chat], true)).failed).toEqual([]);
    expect(fs.existsSync(dir)).toBe(false);
    expect(sh(shop, 'branch', '--list', 'worktree-agent-1')).toBe('');
  });

  it('refuses an id that is no chat', async () => {
    await expect(remove.deleteChats([''])).rejects.toThrow('Not a chat');
    await expect(remove.deleteChats(['../shop'])).rejects.toThrow('Not a chat');
  });
});

describe('the clean-up', () => {
  it('deletes a chat of each kind after 7 days, and keeps one at 6 days, a packed one and a running one', async () => {
    const [old, codex, routed, six, packed, running] = 'abcdef'
      .split('')
      .map((x) => id(8).replace('8888', x.repeat(4)));
    for (const chat of [old, six, running]) claude(chat);
    fakeCodex(home, [codex], { cwd: shop, at: Date.now() });
    file('.mekk/codex-chats.json', { [codex]: { cwd: shop, summary: 'Codex', lastModified: 1 } });
    router(routed);
    file('.mekk/chat-providers.json', { [routed]: { provider: 'openrouter', runtime: 'openrouter-native' } });
    file(`.mekk/transcripts/-shop/${packed}.jsonl.gz`, '');
    for (const chat of [old, codex, routed, running]) await archivedAgo(chat, BIN_MS + 1000);
    await archivedAgo(six, BIN_MS - 86_400_000);
    state.live.set('c', {
      chat: { cwd: '/x', codeDir: '/x', state: { session: { sessionId: running, running: true }, pending: [] } },
    } as never);
    await remove.deleteOld();
    expect(traces(old, codex, routed)).toEqual([]);
    expect((await bin.listBin()).map((b) => b.sessionId).sort()).toEqual([six, packed, running].sort());
    expect(await listed()).toEqual(expect.arrayContaining([six, running]));
  });

  it('keeps one with a file or a commit that is only in its worktree, until that is merged', async () => {
    const [loose, commit] = ['1a', '1b'].map((x) => id(8).replace('8888', x + x));
    const a = await worked(loose, false);
    const b = await worked(commit);
    for (const chat of [loose, commit]) await archivedAgo(chat, Date.now() - WEEK_AGO());
    await remove.deleteOld();
    for (const chat of [loose, commit]) {
      expect(await inBin(chat)).toMatchObject({ unmerged: true });
      expect(await inBin(chat)).not.toHaveProperty('until');
    }
    expect([a.file, b.file].every((f) => fs.existsSync(f))).toBe(true);
    sh(shop, 'merge', '-q', '--ff-only', b.branch);
    await remove.deleteOld();
    expect(await inBin(commit)).toBeUndefined();
    expect(fs.existsSync(b.dir)).toBe(false);
    expect(await inBin(loose)).toBeDefined();
  });

  it('keeps one whose unmerged work is on a branch only, since Archive took its worktree away', async () => {
    const chat = id(8).replace('8888', '2a2a');
    const { dir, branch } = await worked(chat);
    await archivedAgo(chat, BIN_MS + 1000);
    await made.deleteTrees([chat]);
    expect(fs.existsSync(dir)).toBe(false);
    await remove.deleteOld();
    expect(await inBin(chat)).toMatchObject({ unmerged: true });
    expect((await remove.deleteChats([chat], true)).failed).toEqual([]);
    expect(sh(shop, 'branch', '--list', branch)).toBe('');
  });
});
