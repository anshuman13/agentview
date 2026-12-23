import { existsSync, readFileSync } from 'node:fs';
import { expect, it, vi } from 'bun:test';
import type { AgentSession } from '../../session/session.js';

const { RESTORE, saveSoon } = await import('./persist.js');
const { hub, live } = await import('../state.js');

it('keeps writing the crash save while a restart waits', async () => {
  vi.useFakeTimers();
  hub.serving = true;
  hub.restarting = setTimeout(() => undefined, 60_000);
  const chat = {
    state: { session: { sessionId: 's1', provider: 'openrouter', runtime: 'claude-sdk' } },
    crons: [],
    queuedMessages: [],
  };
  live.set('c1', { chat: chat as unknown as AgentSession, watcher: { close: () => undefined } });
  saveSoon();
  vi.advanceTimersByTime(1000);
  vi.useRealTimers();
  for (let i = 0; i < 200 && !existsSync(RESTORE); i++) await Bun.sleep(10);
  expect(JSON.parse(readFileSync(RESTORE, 'utf8')).chats).toEqual([
    { sessionId: 's1', provider: 'openrouter', runtime: 'claude-sdk', crons: [] },
  ]);
  clearTimeout(hub.restarting);
  hub.restarting = null;
  live.clear();
  hub.serving = false;
});
