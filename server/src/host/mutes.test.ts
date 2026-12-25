import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'bun:test';
import { needsYou } from '../../../shared/chat/needsYou.js';
import type { ChatRun, ServerMessage } from '../../../shared/protocol.js';
import type { AgentSession } from '../session/session.js';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'host-mutes-'));
stubEnv('HOME', home);
const mutes = await import('../agent/mutes.js');
const { mute, unmute } = mutes;
const { pin } = await import('../agent/claude/sessions/pins.js');
const { linkSubChat } = await import('../agent/subChats.js');
const ntfy = await import('../../../shared/node/ntfy.js');
const { notifyAway, notifyRunEnded, notifyRunNeeds, notifyStall } = await import('../integrations/notify.js');
const { apis } = await import('./state.js');
const { sendPins } = await import('./seen.js');
const { summary } = await import('./summary.js');

const push = vi.spyOn(ntfy, 'pushNtfy');
const looks = vi.spyOn(mutes, 'isMuted');
const sent: ServerMessage[] = [];
const listen = (v: unknown) => sent.push((v as { m: ServerMessage }).m);
beforeAll(() => void apis.add(listen));
beforeEach(() => push.mockImplementation(async () => true));
afterEach(() => push.mockReset());
afterAll(() => {
  apis.delete(listen);
  push.mockRestore();
  looks.mockRestore();
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

const request = { id: 'p1', kind: 'question' as const, questions: [] };
const asking = (id: string, sessionId: string) =>
  summary(
    {
      id,
      cwd: '/repo',
      title: 'Fix it',
      plans: { ready: false },
      state: { events: [], pending: [request], status: '', session: { running: true, mcp: [], sessionId } },
    } as unknown as AgentSession,
    { stalled: false, unseen: false, run: undefined, refresh: () => undefined },
  );

// Everything a chat can send: a question, a failed turn, its run and a long silence.
async function sends(id: string, sessionId: string) {
  push.mockClear();
  looks.mockClear();
  const chat = asking(id, sessionId);
  const quiet = { ...chat, pending: 0 };
  const run = { id: 'r', kind: 'build', chatId: id, sessionId, title: 'T', why: 'blocked', rounds: [] };
  notifyAway({ type: 'pending', request }, () => chat);
  notifyAway({ type: 'event', event: { id: 'e', kind: 'result', text: 'No', isError: true, at: 1 } }, () => ({
    ...quiet,
    failed: true,
  }));
  notifyRunNeeds(run as unknown as ChatRun, quiet);
  notifyRunEnded(run as unknown as ChatRun, 'repo', true, true);
  notifyStall(chat, 'No output', 0, false);
  // Each one is sent or dropped right after it has read the mutes.
  expect(looks).toHaveBeenCalledTimes(5);
  await Promise.all(looks.mock.results.map((r) => r.value));
  await Bun.sleep(0);
  return push.mock.calls.length;
}

it('sends nothing for a muted chat, which still shows in Needs you', async () => {
  await mute('muted');
  await linkSubChat('went-on', 'muted', 'clear');
  expect(await sends('c1', 'loud')).toBe(5);
  expect(await sends('c2', 'muted')).toBe(0);
  expect(await sends('c3', 'went-on')).toBe(0);
  expect(needsYou([asking('c2', 'muted')]).map((r) => [r.chat.id, r.state])).toEqual([['c2', 'needs']]);
  await unmute('muted');
  expect(await sends('c4', 'muted')).toBe(5);
});

it('tells every client which chats are pinned and muted', async () => {
  await pin('p');
  await mute('m');
  await sendPins();
  expect(sent.at(-1)).toEqual({ type: 'pins', pins: ['p'], mutes: ['m'] });
});
