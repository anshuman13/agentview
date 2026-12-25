import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { ARCHIVE_MS } from '../../../../../shared/protocol.js';
import { stubEnv, unstubAllEnvs } from '../../../../../testing.js';

let home: string;
let archive: typeof import('../../archive.js');
let bin: typeof import('./bin.js');
let pins: typeof import('./pins.js');
let sessions: typeof import('./sessions.js');
const id = (project: number, n: number) =>
  `${project}${n}${project}${n}${project}${n}${project}${n}-1111-4111-8111-111111111111`;
const PROJECTS = [1, 2, 3];

const transcript = (cwd: string, sessionId: string, at = Date.now()) => {
  const dir = path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const line = { type: 'user', uuid: sessionId, sessionId, cwd, message: { role: 'user', content: 'hi' } };
  fs.writeFileSync(
    path.join(dir, `${sessionId}.jsonl`),
    `${JSON.stringify({ ...line, timestamp: new Date(at).toISOString() })}\n`,
  );
};

beforeAll(async () => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'keep-')));
  stubEnv('HOME', home);
  stubEnv('CLAUDE_CONFIG_DIR', path.join(home, '.claude'));
  for (const p of PROJECTS) {
    const cwd = path.join(home, `repo${p}`);
    fs.mkdirSync(cwd);
    for (const n of [1, 2, 3]) transcript(cwd, id(p, n));
  }
  archive = await import('../../archive.js');
  bin = await import('./bin.js');
  pins = await import('./pins.js');
  sessions = await import('./sessions.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

const listed = async () => {
  const binned = new Set((await bin.listBin()).map((b) => b.sessionId));
  const shown = (await sessions.listSessions()).map((s) => s.sessionId).filter((s) => !binned.has(s));
  return [...shown, ...binned].sort();
};

describe('no chat is lost', () => {
  it('lists every transcript in three projects in Sessions or the Bin', async () => {
    const all = PROJECTS.flatMap((p) => [1, 2, 3].map((n) => id(p, n))).sort();
    expect(await listed()).toEqual(all);
    await archive.archiveChats(PROJECTS.map((p) => id(p, 2)));
    expect((await bin.listBin()).map((b) => b.sessionId).sort()).toEqual(PROJECTS.map((p) => id(p, 2)));
    expect(await listed()).toEqual(all);
  });

  it('keeps a binned chat pinned, so Restore brings it back pinned', async () => {
    await pins.pin(id(1, 3));
    expect(await archive.archiveChats([id(1, 3)])).toEqual([id(1, 3)]);
    expect(await pins.listPins()).toContain(id(1, 3));
    await bin.restoreSessions([id(1, 3)]);
    expect((await bin.listBin()).map((b) => b.sessionId)).not.toContain(id(1, 3));
    expect(await pins.listPins()).toContain(id(1, 3));
  });
});

describe('a pinned chat', () => {
  it('stays when old chats are archived', async () => {
    const cwd = path.join(home, 'repo4');
    fs.mkdirSync(cwd);
    const old = Date.now() - 2 * ARCHIVE_MS;
    for (const n of [1, 2]) transcript(cwd, id(4, n), old);
    transcript(cwd, id(4, 3));
    await pins.pin(id(4, 1));
    const { archivePass } = await import('./autoArchive.js');
    await archivePass(new Set(), async () => undefined);
    const binned = (await bin.listBin()).map((b) => b.sessionId).filter((s) => s.startsWith('4'));
    expect(binned).toEqual([id(4, 2)]);
  });
});

describe('a chat you restored', () => {
  it('stays for 7 days without use, and is then archived again', async () => {
    const cwd = path.join(home, 'repo5');
    fs.mkdirSync(cwd);
    transcript(cwd, id(5, 1), Date.now() - 2 * ARCHIVE_MS);
    transcript(cwd, id(5, 2), Date.now() + 2 * ARCHIVE_MS);
    const { archivePass } = await import('./autoArchive.js');
    const archived = async (now?: number) => {
      await archivePass(new Set(), async () => undefined, now);
      return (await bin.binnedIds()).has(id(5, 1));
    };
    expect(await archived()).toBe(true);
    await bin.restoreSessions([id(5, 1)]);
    expect(await archived()).toBe(false);
    expect(await archived(Date.now() + ARCHIVE_MS - 60_000)).toBe(false);
    expect(await archived(Date.now() + ARCHIVE_MS + 60_000)).toBe(true);
  });

  it('keeps the time it had when you undo an archive, also that of an earlier restore', async () => {
    const [never, before] = [id(1, 1), id(2, 1)];
    await archive.archiveChats([before]);
    await bin.restoreSessions([before]);
    const was = await bin.restoredAt();
    await archive.archiveChats([never, before]);
    await bin.restoreSessions([never, before], true);
    expect(await bin.restoredAt()).toEqual(was);
    expect(was[never]).toBeUndefined();
    const binned = await bin.binnedIds();
    expect([never, before].some((s) => binned.has(s))).toBe(false);
  });

  it('counts as used when you took it back, unless it was used after that', () => {
    const chat = (sessionId: string, lastModified: number) => ({
      sessionId,
      title: '',
      cwd: '',
      gitBranch: null,
      lastModified,
    });
    const list = bin.withRestored([chat('old', 1), chat('later', 9), chat('never', 3)], { old: 5, later: 5 });
    expect(list.map((s) => s.lastModified)).toEqual([5, 9, 3]);
  });
});

describe('a project whose folder is gone', () => {
  it('still lists its chats, marked missing', async () => {
    fs.rmSync(path.join(home, 'repo3'), { recursive: true });
    const { markMissing } = await import('../../allChats.js');
    const list = markMissing(await sessions.listSessions());
    const gone = list.filter((s) => s.missing).map((s) => s.sessionId);
    expect(gone.sort()).toEqual([1, 2, 3].map((n) => id(3, n)));
    expect(list.filter((s) => s.cwd?.endsWith('repo1')).every((s) => !s.missing)).toBe(true);
  });
});
