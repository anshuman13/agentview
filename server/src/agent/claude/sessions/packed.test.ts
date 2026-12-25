import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../../testing.js';

let home: string;
let bin: typeof import('./bin.js');
let packed: typeof import('./packed.js');
let all: typeof import('../../allChats.js');
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const AT = Date.parse('2026-03-02T10:00:00Z');
const SLUG = '-shop';
const project = () => path.join(home, '.claude', 'projects', SLUG);
const archive = () => path.join(home, '.mekk', 'transcripts', SLUG);
const gz = (n: number) => path.join(archive(), `${id(n)}.jsonl.gz`);

// As the chats were packed until now: the messages in one file, the subagents in a folder beside it.
function pack(n: number, said: string[]) {
  const line = (text: string, i: number) =>
    JSON.stringify({
      type: i % 2 ? 'assistant' : 'user',
      uuid: `${id(n).slice(0, -2)}${String(i).padStart(2, '0')}`,
      parentUuid: i ? `${id(n).slice(0, -2)}${String(i - 1).padStart(2, '0')}` : null,
      sessionId: id(n),
      cwd: '/shop',
      message: { role: i % 2 ? 'assistant' : 'user', content: i % 2 ? [{ type: 'text', text }] : text },
      timestamp: new Date(AT + i * 1000).toISOString(),
    });
  const sub = path.join(archive(), id(n), 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'agent-1.jsonl'), '{}\n');
  fs.writeFileSync(gz(n), Bun.gzipSync(`${said.map(line).join('\n')}\n`));
  // The date of a file has parts of a millisecond.
  fs.utimesSync(gz(n), (AT + 0.386) / 1000, (AT + 0.386) / 1000);
}

beforeAll(async () => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'packed-')));
  stubEnv('HOME', home);
  stubEnv('CLAUDE_CONFIG_DIR', path.join(home, '.claude'));
  bin = await import('./bin.js');
  packed = await import('./packed.js');
  all = await import('../../allChats.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

const claude = async () => [(await import('../../registry.js')).provider('claude').transcripts];
const found = async (words: string[]) =>
  (await all.searchAll(words, 50, await claude())).map((h) => [h.sessionId, h.text]);

describe('a chat packed months ago', () => {
  it('shows in Archived without a day, and in search', async () => {
    pack(1, ['Calendar for repairs', 'Two tax rates can wait', 'Good']);
    expect(await bin.listBin()).toEqual([
      {
        sessionId: id(1),
        title: 'Calendar for repairs',
        cwd: '/shop',
        lastModified: AT + 2000,
        deletedAt: AT,
      },
    ]);
    expect(await bin.archivedAs(id(1))).toEqual({});
    expect(await found(['tax', 'rates'])).toEqual([[id(1), 'Two tax rates can wait']]);
  });

  it('can be read with all its messages and stays archived', async () => {
    await packed.unpack(id(1));
    const events = (await (await claude())[0].read(id(1))) ?? [];
    expect(events.flatMap((e) => (e.kind === 'user' || e.kind === 'assistant' ? [e.text] : []))).toEqual([
      'Calendar for repairs',
      'Two tax rates can wait',
      'Good',
    ]);
    expect(fs.existsSync(path.join(project(), id(1), 'subagents', 'agent-1.jsonl'))).toBe(true);
    expect(await bin.binnedIds()).toEqual(new Set([id(1)]));
    expect(await found(['tax'])).toHaveLength(1);
  });

  it('is a normal chat once it is restored', async () => {
    await bin.restoreSessions([id(1)]);
    expect(await bin.listBin()).toEqual([]);
    expect(fs.existsSync(gz(1))).toBe(false);
    const list = await all.listAll(await claude());
    expect(list.map((s) => [s.sessionId, s.lastModified])).toEqual([[id(1), AT + 2000]]);
  });

  it('keeps its date when it is archived again, also when its file was changed', async () => {
    const now = new Date();
    fs.utimesSync(path.join(project(), `${id(1)}.jsonl`), now, now);
    await (await import('../../archive.js')).archiveChats([id(1)]);
    expect((await bin.listBin()).map((b) => b.lastModified)).toEqual([AT + 2000]);
    await bin.restoreSessions([id(1)]);
  });

  it('keeps its packed copy and says why when it can not be restored', async () => {
    pack(2, ['Hello']);
    const before = fs.readFileSync(gz(2));
    fs.chmodSync(project(), 0o500);
    await expect(bin.restoreSessions([id(2)])).rejects.toThrow('permission denied');
    fs.chmodSync(project(), 0o700);
    expect(fs.readFileSync(gz(2)).equals(before)).toBe(true);
    expect(await bin.binnedIds()).toEqual(new Set([id(2)]));

    fs.writeFileSync(gz(2), before.subarray(0, 40));
    await expect(bin.restoreSessions([id(2)])).rejects.toThrow('its packed copy is damaged');
    expect(fs.readdirSync(project()).filter((f) => f.includes(id(2)))).toEqual([]);
    expect((await bin.listBin()).map((b) => b.sessionId)).toEqual([id(2)]);
  });
});
