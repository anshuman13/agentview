import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import { ARCHIVE_MS } from '../../../shared/protocol.js';
import { fakeCodex } from './codex/fakeCodex.js';

let home: string;
let cwd: string;
let archive: typeof import('./archive.js');
let bin: typeof import('./claude/sessions/bin.js');
let all: typeof import('./allChats.js');
let pass: typeof import('./claude/sessions/autoArchive.js');
const id = (kind: number) => `${String(kind).repeat(8)}-1111-7111-8111-111111111111`;
const [CLAUDE, CODEX, ROUTER, CLI] = [1, 2, 3, 4].map(id);
const old = Date.now() - 2 * ARCHIVE_MS;

beforeAll(async () => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'archive-')));
  cwd = path.join(home, 'shop');
  fs.mkdirSync(cwd);
  stubEnv('HOME', home);
  stubEnv('CLAUDE_CONFIG_DIR', path.join(home, '.claude'));
  stubEnv('AGENTVIEW_LIMITS_DIR', path.join(home, '.mekk'));
  // CLI is a thread that Mekk never ran.
  fakeCodex(home, [CODEX, CLI], { cwd, at: old });
  const file = (rel: string, data: unknown) => {
    fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
    fs.writeFileSync(path.join(home, rel), `${JSON.stringify(data)}\n`);
  };
  const said = {
    type: 'user',
    uuid: CLAUDE,
    sessionId: CLAUDE,
    cwd,
    message: { role: 'user', content: 'A Claude chat' },
  };
  file(`.claude/projects/${cwd.replace(/[^a-zA-Z0-9]/g, '-')}/${CLAUDE}.jsonl`, {
    ...said,
    timestamp: new Date(old).toISOString(),
  });
  file('.mekk/codex-chats.json', { [CODEX]: { cwd, summary: 'A Codex chat', lastModified: old } });
  file(`.mekk/openrouter-private/chats/${ROUTER}.json`, {
    info: {
      sessionId: ROUTER,
      cwd,
      title: 'An OpenRouter chat',
      provider: 'openrouter',
      gitBranch: null,
      lastModified: old,
    },
    events: [],
    messages: [],
  });
  file('.mekk/chat-providers.json', {
    [CODEX]: { provider: 'codex', runtime: 'codex-app-server' },
    [ROUTER]: { provider: 'openrouter', runtime: 'openrouter-native' },
  });
  archive = await import('./archive.js');
  bin = await import('./claude/sessions/bin.js');
  all = await import('./allChats.js');
  pass = await import('./claude/sessions/autoArchive.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

// The chats the lists show.
const listed = async () => {
  const binned = await bin.binnedIds();
  return (await all.listAll()).map((s) => s.sessionId).filter((s) => !binned.has(s));
};

describe.each([
  [CLAUDE, 'A Claude chat'],
  [CODEX, 'A Codex chat'],
  [ROUTER, 'An OpenRouter chat'],
])('the chat %s', (chat, title) => {
  it('is archived, listed in Archived with its name, and back after Undo', async () => {
    expect(await listed()).toContain(chat);
    expect(await archive.archiveChats([chat])).toEqual([chat]);
    expect(await listed()).not.toContain(chat);
    expect(await bin.listBin()).toEqual([
      expect.objectContaining({ sessionId: chat, title, cwd, until: expect.any(Number) }),
    ]);
    await bin.restoreSessions([chat]);
    expect(await bin.listBin()).toEqual([]);
    expect(await listed()).toContain(chat);
  });
});

describe('a chat with nothing saved', () => {
  it('is not archived', async () => {
    expect(await archive.archiveChats([id(9)])).toEqual([]);
    expect(await bin.listBin()).toEqual([]);
  });
});

describe('the clean-up', () => {
  it('archives each kind of idle chat but the newest of the folder and those Mekk never ran', async () => {
    const later = Date.now() + 2 * ARCHIVE_MS;
    const claude = path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    const newest = { type: 'user', uuid: id(5), sessionId: id(5), cwd, message: { role: 'user', content: 'New' } };
    const line = JSON.stringify({ ...newest, timestamp: new Date(later).toISOString() });
    fs.writeFileSync(path.join(claude, `${id(5)}.jsonl`), `${line}\n`);
    await pass.archivePass(new Set(), async () => undefined, later);
    expect((await listed()).sort()).toEqual([CLI, id(5)]);
  });
});
