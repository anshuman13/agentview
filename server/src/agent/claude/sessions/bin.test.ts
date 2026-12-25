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
let sessions: typeof import('./sessions.js');
const ID = '11111111-1111-4111-8111-111111111111';
const OLD = '22222222-2222-4222-8222-222222222222';
const EXP = '55555555-5555-4555-8555-555555555555';
const slug = () => cwd.replace(/[^a-zA-Z0-9]/g, '-');
const project = () => path.join(home, '.claude', 'projects', slug());
const archive = () => path.join(home, '.mekk', 'transcripts', slug());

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
  sessions = await import('./sessions.js');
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
  it('archives an expired entry gzipped with its subagents and leaves no source', async () => {
    transcript(EXP);
    const sub = path.join(project(), EXP, 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, 'agent-1.jsonl'), '{}\n');
    await archiveChats([EXP]);
    const packed = (await bin.listBin(Date.now() + BIN_MS + 1000)).find((b) => b.sessionId === EXP);
    expect(packed).toMatchObject({ title: 'first prompt' });
    expect(packed?.until).toBeUndefined();
    const gz = path.join(archive(), `${EXP}.jsonl.gz`);
    expect(new TextDecoder().decode(Bun.gunzipSync(fs.readFileSync(gz)))).toContain('first prompt');
    expect(fs.existsSync(path.join(archive(), EXP, 'subagents', 'agent-1.jsonl'))).toBe(true);
    expect(fs.existsSync(path.join(project(), `${EXP}.jsonl`))).toBe(false);
    expect(fs.existsSync(path.join(project(), EXP))).toBe(false);
    expect((await sessions.listSessions()).map((s) => s.sessionId)).not.toContain(EXP);
  });
});
