import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { ServerMessage } from '../../../shared/protocol.js';
import type { AgentSession } from '../session/session.js';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'host-seen-'));
stubEnv('HOME', home);
const store = await import('../agent/claude/sessions/seen.js');
const { linkSubChat } = await import('../session/build/subChats.js');
const { apis } = await import('./state.js');
const { endedFailed, noteSeen, refreshMarks, sendMark, unseenChat } = await import('./seen.js');

const sent: ServerMessage[] = [];
const listen = (v: unknown) => sent.push((v as { m: ServerMessage }).m);
beforeAll(() => void apis.add(listen));
afterAll(() => {
  apis.delete(listen);
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});
beforeEach(() => void sent.splice(0));

const fake = (sessionId: string | null, unattended = false) =>
  ({
    id: `chat-${sessionId}`,
    failed: false,
    driver: { unattended },
    state: { session: { sessionId, running: false } },
  }) as unknown as AgentSession;
const session = { type: 'session', session: {} } as ServerMessage;
const said = { type: 'event', event: { kind: 'user' } } as ServerMessage;

async function send(chat: AgentSession) {
  await noteSeen(chat, said);
  chat.state.session.running = true;
  await noteSeen(chat, session);
}
async function end(chat: AgentSession, failed = false) {
  await Bun.sleep(2);
  chat.failed = failed;
  chat.state.session.running = false;
  return noteSeen(chat, session);
}
// As the seen route does when a client shows the chat.
async function open(row: string, unread = false) {
  await Bun.sleep(2);
  await store.markSeen(row, unread);
  await sendMark(row);
}

describe('the seen state', () => {
  it('stays read when the device that shows the chat reports it after the turn', async () => {
    const chat = fake('watched');
    await send(chat);
    await end(chat);
    await open('watched');
    expect(unseenChat(chat)).toBe(false);
  });

  it('marks a turn that ends with nobody watching, once, and tells every client', async () => {
    const chat = fake('away');
    await send(chat);
    expect(unseenChat(chat)).toBe(false);
    expect(await end(chat)).toBe(true);
    expect(unseenChat(chat)).toBe(true);
    expect(sent).toEqual([{ type: 'seen', sessionId: 'away', unseen: true, failed: false }]);
    expect(await noteSeen(chat, session)).toBe(false);
  });

  it('marks a chat that was opened earlier and is covered when its turn ends', async () => {
    const chat = fake('covered');
    await open('covered');
    await send(chat);
    await end(chat);
    expect(unseenChat(chat)).toBe(true);
  });

  it('clears on every client when one opens the chat', async () => {
    const chat = fake('opened');
    await send(chat);
    await end(chat);
    sent.splice(0);
    await open('opened');
    expect(unseenChat(chat)).toBe(false);
    expect(sent).toEqual([{ type: 'seen', sessionId: 'opened', unseen: false, failed: false }]);
  });

  it('keeps a failure unseen until the chat is opened, also over a restart', async () => {
    const chat = fake('broken');
    await send(chat);
    await end(chat, true);
    await refreshMarks();
    expect(store.rowMark(await store.readMarks(), 'broken')).toEqual({ unseen: true, failed: true });
    expect(endedFailed('broken')).toBe(true);
    await open('broken');
    expect(store.rowMark(await store.readMarks(), 'broken')).toEqual({ failed: true });
  });

  it('never marks a chat without an entry, and gives a scheduled job none', async () => {
    const old = fake('old');
    old.state.session.running = true;
    await noteSeen(old, session);
    await end(old);
    expect(unseenChat(old)).toBe(false);
    const job = fake('job', true);
    await send(job);
    await end(job);
    expect(unseenChat(job)).toBe(false);
  });

  it('gives a new chat its entry once its session id is known', async () => {
    const chat = fake(null);
    await send(chat);
    chat.state.session.sessionId = 'late';
    await noteSeen(chat, session);
    await end(chat);
    expect(unseenChat(chat)).toBe(true);
  });

  it('does not mark on other changes, such as a rename', async () => {
    const chat = fake('renamed');
    await send(chat);
    await end(chat);
    await open('renamed');
    chat.title = 'New name';
    expect(await noteSeen(chat, session)).toBe(false);
    expect(unseenChat(chat)).toBe(false);
  });

  it('marks the row of a sub-chat', async () => {
    const chat = fake('root');
    await send(chat);
    await linkSubChat('sub', 'root', 'clear');
    chat.state.session.sessionId = 'sub';
    await end(chat);
    expect(unseenChat(chat)).toBe(true);
    expect(sent.at(-1)).toMatchObject({ type: 'seen', sessionId: 'root', unseen: true });
    expect('sub' in (await store.readMarks()).seen).toBe(false);
  });

  it('shows a chat marked as unread without a new turn', async () => {
    const chat = fake('unread');
    await open('unread', true);
    expect(unseenChat(chat)).toBe(true);
  });
});
