import { afterAll, afterEach, beforeEach, expect, it, vi } from 'bun:test';
import { advanceTimersByTimeAsync } from '../../../testing.js';
import * as notify from '../integrations/notify.js';
import type { AgentSession } from '../session/session.js';

const saveAndExit = vi.fn();
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  './restore/persist.js': { ...(await import('./restore/persist.js')) },
  './listing.js': { ...(await import('./listing.js')) },
  './chats.js': { ...(await import('./chats.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
  post.mockRestore();
});
vi.mock('./restore/persist.js', () => ({ saveAndExit, remember: vi.fn() }));
const runs = {
  holdSteps: false,
  buildFor: (_id: string): object | undefined => undefined,
  activeFor: () => undefined,
};
vi.mock('./listing.js', () => ({ runs, summaryOf: (chat: { title: string }) => ({ title: chat.title }) }));
vi.mock('./chats.js', () => ({ closeChat: vi.fn() }));

const { cancelRestart, restart, restartStatus } = await import('./lifecycle.js');
const { apis, hub, live } = await import('./state.js');

const sent: unknown[] = [];
const send = (v: unknown) => void sent.push((v as { m: unknown }).m);
const chat = (id: string, running: boolean) =>
  ({
    id,
    title: `Chat ${id}`,
    state: { session: { running }, pending: [], events: [] },
    driver: { runningTasks: () => [] },
  }) as unknown as AgentSession;
const post = vi.spyOn(notify, 'post').mockImplementation(() => undefined);
const watcher = {
  close() {
    /* nothing to stop */
  },
};
const liveChat = (id: string) => {
  const l = live.get(id);
  if (!l) throw new Error(`no live chat ${id}`);
  return l.chat;
};

beforeEach(() => {
  vi.useFakeTimers();
  apis.add(send);
  live.set('a', { chat: chat('a', true), watcher });
});

afterEach(() => {
  cancelRestart();
  live.clear();
  apis.delete(send);
  sent.length = 0;
  saveAndExit.mockClear();
  post.mockClear();
  vi.useRealTimers();
});

it('waits for a busy chat and restarts within a second of it going idle', async () => {
  expect(restart(false, true)).toEqual({
    restarting: true,
    waitingOn: [{ id: 'a', title: 'Chat a', why: 'turn running' }],
  });
  const a = { id: 'a', title: 'Chat a', why: 'turn running' };
  expect(sent).toEqual([{ type: 'restarting', waitingOn: [a] }]);
  await advanceTimersByTimeAsync(2000);
  expect(sent).toHaveLength(1);
  live.set('b', { chat: chat('b', true), watcher });
  await advanceTimersByTimeAsync(1000);
  expect(sent).toEqual([
    { type: 'restarting', waitingOn: [a] },
    { type: 'restarting', waitingOn: [a, { id: 'b', title: 'Chat b', why: 'turn running' }] },
  ]);
  liveChat('b').state.session.running = false;
  await advanceTimersByTimeAsync(2000);
  expect(saveAndExit).not.toHaveBeenCalled();
  expect(restartStatus().waitingOn).toHaveLength(1);
  liveChat('a').state.session.running = false;
  await advanceTimersByTimeAsync(1000);
  expect(saveAndExit).toHaveBeenCalled();
});

it('cancels at the deadline instead of restarting', async () => {
  const release = vi.fn();
  Object.assign(liveChat('a'), { build: { release } });
  restart(false, true, 60_000);
  expect(runs.holdSteps).toBe(true);
  await advanceTimersByTimeAsync(61_000);
  expect(saveAndExit).not.toHaveBeenCalled();
  expect(hub.restarting).toBeNull();
  expect(restartStatus()).toEqual({ restarting: false });
  const text = 'Restart cancelled: Chat a still busy after 1 min. Force it with ?force';
  expect(sent).toContainEqual({ type: 'restart_cancelled', text });
  expect(post).toHaveBeenCalledWith('Restart cancelled', '', text, {
    kind: 'finished',
    target: { type: 'view', id: 'sessions' },
  });
  expect(runs.holdSteps).toBe(false);
  expect(release).toHaveBeenCalled();
});

it('lets builds go on when another chat stays busy, and holds them again once it is idle', async () => {
  const release = vi.fn();
  Object.assign(liveChat('a'), { build: { release } });
  restart(false, true);
  await advanceTimersByTimeAsync(2 * 60_000);
  expect(runs.holdSteps).toBe(true);
  await advanceTimersByTimeAsync(61_000);
  expect(runs.holdSteps).toBe(false);
  expect(release).toHaveBeenCalledTimes(1);
  expect(restartStatus().restarting).toBe(true);
  live.set('b', { chat: chat('b', true), watcher });
  runs.buildFor = (id) => (id === 'b' ? {} : undefined);
  liveChat('a').state.session.running = false;
  await advanceTimersByTimeAsync(5 * 60_000);
  runs.buildFor = () => undefined;
  expect(runs.holdSteps).toBe(true);
  expect(saveAndExit).not.toHaveBeenCalled();
});

it('restarts at once with now and stops waiting when cancelled', async () => {
  restart(true, true);
  expect(saveAndExit).toHaveBeenCalled();
  cancelRestart();
  saveAndExit.mockClear();
  restart(false, true);
  expect(cancelRestart()).toEqual({ restarting: false });
  expect(sent).toContainEqual({ type: 'restart_cancelled', text: 'Restart cancelled' });
  liveChat('a').state.session.running = false;
  await advanceTimersByTimeAsync(2000);
  expect(saveAndExit).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});
