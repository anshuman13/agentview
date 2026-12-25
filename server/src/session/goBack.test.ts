import { afterEach, describe, expect, it } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeSession } from '../agent/claude/testSession.js';
import type { AgentSession } from './session.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const dirs: string[] = [];
let sessions = 0;

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// A chat of three questions. The agent made new.ts and changed prices.ts after the second one. The file part of the CLI
// is a stand-in that knows the files as they were then.
async function chat() {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'go-back-'));
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR ?? '', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  dirs.push(cwd, dir);
  mkdirSync(dir, { recursive: true });
  const sessionId = `22222222-2222-4333-8444-${String(++sessions).padStart(12, '0')}`;
  const transcript = path.join(dir, `${sessionId}.jsonl`);
  const add = (n: number, type: 'user' | 'assistant', text: string, parent: number | null) =>
    appendFileSync(
      transcript,
      `${JSON.stringify({
        type,
        uuid: uuid(n),
        parentUuid: parent && uuid(parent),
        sessionId,
        cwd,
        isSidechain: false,
        timestamp: new Date(1_800_000_000_000 + n * 1000).toISOString(),
        message: { role: type, content: type === 'user' ? text : [{ type: 'text', text }] },
      })}\n`,
    );
  add(1, 'user', 'What do we charge?', null);
  add(2, 'assistant', 'Thirty.', 1);
  add(3, 'user', 'Make it forty', 2);
  add(4, 'assistant', 'Done.', 3);
  add(5, 'user', 'Thanks', 4);
  add(6, 'assistant', 'Any time.', 5);
  const prices = path.join(cwd, 'prices.ts');
  const made = path.join(cwd, 'new.ts');
  writeFileSync(prices, 'forty');
  writeFileSync(made, 'made');
  const rewindFiles = async (at: string, o?: { dryRun: boolean }) => {
    if (at === uuid(5)) return { canRewind: true, filesChanged: [] };
    if (!o?.dryRun) {
      writeFileSync(prices, 'thirty');
      rmSync(made, { force: true });
    }
    return { canRewind: true, filesChanged: [prices, made], insertions: 1, deletions: 1 };
  };
  const open = async () => {
    const s = claudeSession(cwd, sessionId);
    const q = { close: () => undefined, rewindFiles };
    const start = () => void Object.assign(s.driver, { q });
    Object.assign(s.driver, { start, send: () => undefined });
    await s.loadHistory();
    return s;
  };
  const files = () => [readFileSync(prices, 'utf8'), existsSync(made)];
  const s = await open();
  return { s, open, add, files, prices, cwd };
}

const texts = (s: AgentSession) =>
  s.state.events.flatMap((e) => (e.kind === 'user' || e.kind === 'assistant' ? [e.text] : []));
const idOf = (s: AgentSession, text: string) =>
  s.state.events.find((e) => e.kind === 'user' && e.text === text)?.id ?? '';
const back = (s: AgentSession, text: string) => s.back.go(idOf(s, text), s.state.events);
const pointOf = (s: AgentSession) => (s.driver as unknown as { point: object | null }).point;

const ALL = ['What do we charge?', 'Thirty.', 'Make it forty', 'Done.', 'Thanks', 'Any time.'];

describe('going back to before a message', () => {
  it('takes the chat and the files back, and Undo brings both back', async () => {
    const { s, files } = await chat();
    expect(texts(s)).toEqual(ALL);
    const before = [...s.state.events];
    await back(s, 'Make it forty');
    expect(texts(s)).toEqual(ALL.slice(0, 2));
    expect(files()).toEqual(['thirty', false]);
    expect(s.state.session.wentBack).toMatchObject({ text: 'Make it forty', files: 2 });
    expect(pointOf(s)).toEqual({ prompt: uuid(3), after: uuid(2) });
    await s.back.undo();
    expect(s.state.events).toEqual(before);
    expect(files()).toEqual(['forty', true]);
    expect([s.state.session.wentBack, pointOf(s)]).toEqual([null, null]);
    await expect(s.back.undo()).rejects.toThrow('no longer be undone');
  });

  it('can still undo after a restart, and after going back twice', async () => {
    const { s, open, files } = await chat();
    await back(s, 'Thanks');
    expect(s.state.session.wentBack).toMatchObject({ files: 0 });
    await back(s, 'Make it forty');
    s.close();
    const again = await open();
    expect(texts(again)).toEqual(ALL.slice(0, 2));
    expect(again.state.session.wentBack).toMatchObject({ text: 'Make it forty', files: 2 });
    await again.back.undo();
    expect([texts(again), files()]).toEqual([ALL, ['forty', true]]);
  });

  it('starts a new conversation when it goes back to before the first message', async () => {
    const { s } = await chat();
    await back(s, 'What do we charge?');
    expect(texts(s)).toEqual([]);
    expect(pointOf(s)).toEqual({ prompt: uuid(1), after: null });
  });

  it('does not undo over a file that was changed since', async () => {
    const { s, files, prices } = await chat();
    await back(s, 'Make it forty');
    writeFileSync(prices, 'my own');
    await expect(s.back.undo()).rejects.toThrow('prices.ts was changed after you went back');
    expect(files()).toEqual(['my own', false]);
    expect(texts(s)).toEqual(ALL.slice(0, 2));
  });

  it('goes on from there with the next message, and then has nothing to undo', async () => {
    const { s, open, add } = await chat();
    await back(s, 'Make it forty');
    s.sendPrompt('Make it fifty');
    expect(s.state.session.wentBack).toBeNull();
    const answer = { type: 'assistant', parent_tool_use_id: null, message: { content: [], usage: {} } };
    (s.driver as unknown as { handle(m: unknown): void }).handle(answer);
    expect(pointOf(s)).toBeNull();
    add(7, 'user', 'Make it fifty', 2);
    add(8, 'assistant', 'Fifty it is.', 7);
    s.close();
    const again = await open();
    expect(texts(again)).toEqual([...ALL.slice(0, 2), 'Make it fifty', 'Fifty it is.']);
    expect(again.state.session.wentBack).toBeUndefined();
  });

  it('waits for the agent to stop', async () => {
    const { s, files } = await chat();
    s.setSession({ running: true });
    await expect(back(s, 'Make it forty')).rejects.toThrow('Stop the agent');
    expect(files()).toEqual(['forty', true]);
  });

  it('refuses when the files that change cannot be listed', async () => {
    const { s, files } = await chat();
    const refused = async (rewind: () => Promise<object>, why: string) => {
      const asked: unknown[][] = [];
      const seen = (...args: unknown[]) => {
        asked.push(args);
        return rewind();
      };
      Object.assign(s.driver, { rewind: seen });
      const id = idOf(s, 'Make it forty');
      await expect(back(s, 'Make it forty')).rejects.toThrow(
        `Can’t go back: it can’t be seen right now which files change (${why})`,
      );
      expect(asked).toEqual([[id, true]]);
    };
    await refused(async () => ({ canRewind: false, error: 'no checkpoint' }), 'no checkpoint');
    await refused(async () => ({ canRewind: true }), 'the agent gave no list');
    await refused(() => Promise.reject(new Error('closed')), 'closed');
    expect([texts(s), files()]).toEqual([ALL, ['forty', true]]);
  });

  it('finds a message sent since the chat was opened by the uuid it was sent with', async () => {
    const { s } = await chat();
    const { handed } = s.driver as unknown as { handed: { track(id: string, next: boolean): string } };
    const sent = handed.track('mine', false);
    const asked: string[] = [];
    const rewindFiles = async (at: string) => {
      asked.push(at);
      return { canRewind: true, filesChanged: [] };
    };
    Object.assign(s.driver, { q: { close: () => undefined, rewindFiles }, start: () => undefined });
    await s.back.preview('mine');
    expect(asked).toEqual([sent]);
  });

  it('tells a message that changed no files', async () => {
    const { s } = await chat();
    expect(await s.back.preview(idOf(s, 'Thanks'))).toEqual({ files: [], insertions: 0, deletions: 0 });
    const list = await s.back.preview(idOf(s, 'Make it forty'));
    expect(list).toEqual({ files: ['prices.ts', 'new.ts'], insertions: 1, deletions: 1 });
  });
});
