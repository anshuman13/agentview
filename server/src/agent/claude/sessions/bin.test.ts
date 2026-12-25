import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { getSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { BIN_MS } from '../../../../../shared/protocol.js';
import { stubEnv, unstubAllEnvs } from '../../../../../testing.js';

let home: string;
let cwd: string;
let archiveChats: typeof import('../../archive.js').archiveChats;
let bin: typeof import('./bin.js');
const ID = '11111111-1111-4111-8111-111111111111';
const OLD = '22222222-2222-4222-8222-222222222222';
const EXP = '55555555-5555-4555-8555-555555555555';
const slug = () => cwd.replace(/[^a-zA-Z0-9]/g, '-');
const project = () => path.join(home, '.claude', 'projects', slug());

const transcript = (id: string, daysOld = 0) => {
  const dir = project();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(
    file,
    `${JSON.stringify({ type: 'user', uuid: id, sessionId: id, cwd, message: { role: 'user', content: 'first prompt' }, timestamp: new Date().toISOString() })}\n`,
  );
  const t = new Date(Date.now() - daysOld * 86_400_000);
  fs.utimesSync(file, t, t);
};

beforeAll(async () => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bin-')));
  cwd = path.join(home, 'repo');
  fs.mkdirSync(cwd);
  stubEnv('HOME', home);
  stubEnv('CLAUDE_CONFIG_DIR', path.join(home, '.claude'));
  transcript(ID);
  transcript(OLD, 8);
  ({ archiveChats } = await import('../../archive.js'));
  bin = await import('./bin.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('archiveChats', () => {
  it('moves a chat older than the bin window to the bin', async () => {
    expect(Date.now() - (await getSessionInfo(OLD, { dir: cwd }))!.lastModified).toBeGreaterThan(BIN_MS);
    expect(await archiveChats([OLD])).toEqual([OLD]);
    expect((await bin.listBin()).map((b) => b.sessionId)).toContain(OLD);
  });
});

describe('listBin', () => {
  it('keeps the messages of a chat past its day, for the clean-up to delete', async () => {
    transcript(EXP);
    await archiveChats([EXP]);
    await bin.noteInBin([EXP], { deletedAt: Date.now() - 2 * BIN_MS });
    const found = (await bin.listBin()).find((b) => b.sessionId === EXP);
    expect(found?.until).toBeLessThan(Date.now());
    expect(fs.existsSync(path.join(project(), `${EXP}.jsonl`))).toBe(true);
  });

  it('names no day for a chat with unmerged work, and does not bring back one that is half deleted', async () => {
    await bin.noteInBin([EXP], { unmerged: true, half: true });
    expect((await bin.listBin()).find((b) => b.sessionId === EXP)).not.toHaveProperty('until');
    await expect(bin.restoreSessions([EXP])).rejects.toThrow('Part of this chat is deleted already');
  });
});
