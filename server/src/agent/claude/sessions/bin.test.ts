import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { getSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { BIN_MS } from '../../../../../shared/protocol.js';
import { stubEnv, unstubAllEnvs } from '../../../../../testing.js';

let home: string;
let cwd: string;
let bin: typeof import('./bin.js');
let sessions: typeof import('./sessions.js');
const ID = '11111111-1111-4111-8111-111111111111';
const OLD = '22222222-2222-4222-8222-222222222222';
const NEW = '44444444-4444-4444-8444-444444444444';
const EXP = '55555555-5555-4555-8555-555555555555';
const slug = () => cwd.replace(/[^a-zA-Z0-9]/g, '-');
const project = () => path.join(home, '.claude', 'projects', slug());
const archive = () => path.join(home, '.agentview', 'transcripts', slug());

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
  bin = await import('./bin.js');
  sessions = await import('./sessions.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('renameClaude', () => {
  it('refuses an unknown session', async () => {
    expect(await sessions.renameClaude('33333333-3333-4333-8333-333333333333', 'x')).toBe(false);
  });

  it('lists the latest title after two renames', async () => {
    expect(await sessions.renameClaude(ID, 'First')).toBe(true);
    expect(await sessions.renameClaude(ID, 'Second')).toBe(true);
    const list = await sessions.listSessions();
    expect(list.find((s) => s.sessionId === ID)?.summary).toBe('Second');
  });
});

describe('removeSession', () => {
  it('moves a chat older than the bin window to the bin when archiving', async () => {
    expect(Date.now() - (await getSessionInfo(OLD, { dir: cwd }))!.lastModified).toBeGreaterThan(BIN_MS);
    expect(await bin.removeSession(OLD, false, true)).toEqual({ purged: false });
    expect((await bin.listBin()).map((b) => b.sessionId)).toContain(OLD);
  });

  it('archives a chat older than the bin window without archive', async () => {
    transcript(OLD, 8);
    expect(await bin.removeSession(OLD, false)).toEqual({ purged: true });
    expect(await getSessionInfo(OLD, { dir: cwd })).toBeUndefined();
    expect(fs.existsSync(path.join(archive(), `${OLD}.jsonl.gz`))).toBe(true);
  });

  it('deletes forever on purge', async () => {
    transcript(NEW);
    expect(await bin.removeSession(NEW, true)).toEqual({ purged: true });
    expect(await getSessionInfo(NEW, { dir: cwd })).toBeUndefined();
    expect(fs.existsSync(path.join(archive(), `${NEW}.jsonl.gz`))).toBe(false);
  });
});

describe('listBin', () => {
  it('archives an expired entry gzipped with its subagents and leaves no source', async () => {
    transcript(EXP);
    const sub = path.join(project(), EXP, 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, 'agent-1.jsonl'), '{}\n');
    expect(await bin.removeSession(EXP, false, true)).toEqual({ purged: false });
    expect((await bin.listBin(Date.now() + BIN_MS + 1000)).map((b) => b.sessionId)).not.toContain(EXP);
    const gz = path.join(archive(), `${EXP}.jsonl.gz`);
    expect(new TextDecoder().decode(Bun.gunzipSync(fs.readFileSync(gz)))).toContain('first prompt');
    expect(fs.existsSync(path.join(archive(), EXP, 'subagents', 'agent-1.jsonl'))).toBe(true);
    expect(fs.existsSync(path.join(project(), `${EXP}.jsonl`))).toBe(false);
    expect(fs.existsSync(path.join(project(), EXP))).toBe(false);
    expect((await sessions.listSessions()).map((s) => s.sessionId)).not.toContain(EXP);
  });
});
