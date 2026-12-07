import { afterAll, describe, expect, it, vi } from 'bun:test';
import { Runs } from '../session/build/runs.js';

const mocks = {
  runs: new Runs(),
  open: vi.fn(),
  saved: {
    chats: [
      { sessionId: 'A', crons: [] },
      { sessionId: 'B', crons: [] },
    ],
  } as { chats: object[] },
};

// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  'node:fs/promises': { ...(await import('node:fs/promises')) },
  './listing.js': { ...(await import('./listing.js')) },
  './persist.js': { ...(await import('./persist.js')) },
  './chats.js': { ...(await import('./chats.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
  live.clear();
});
vi.mock('node:fs/promises', () => ({
  readFile: async () => JSON.stringify(mocks.saved),
  rm: async () => undefined,
}));
vi.mock('./listing.js', () => ({ runs: mocks.runs }));
vi.mock('./persist.js', () => ({ RESTORE: '/nowhere/restore.json', saveSoon: vi.fn() }));
vi.mock('./chats.js', () => ({ openSaved: mocks.open }));

const { restoreChats } = await import('./restoreChats.js');
const { live } = await import('./state.js');

describe('restoreChats', () => {
  it('keeps the job run of a chat that came back, rebinds it and ends the run of one that did not', async () => {
    const job = (sessionId: string) =>
      mocks.runs.start({ kind: 'job', sessionId, chatId: 'old', title: 't', what: 'w', provider: 'claude' });
    const a = job('A');
    const b = job('B');
    mocks.open.mockImplementation(async (sessionId: string) => {
      if (sessionId === 'B') throw new Error('gone');
      const chat = {
        id: 'new',
        state: { session: { sessionId } },
        wakeups: {
          restore() {
            /* no wakeups to restore */
          },
        },
      };
      const watcher = {
        close() {
          /* nothing to stop */
        },
      };
      live.set('new', { chat: chat as never, watcher });
      return chat;
    });
    await restoreChats();
    expect(mocks.runs.get(a)).toMatchObject({ state: 'running', chatId: 'new' });
    expect(mocks.runs.get(b)).toMatchObject({ state: 'done', why: 'AgentView restarted' });
  });

  it('keeps a job run waiting for review although its chat did not come back', async () => {
    const id = mocks.runs.start({
      kind: 'job',
      sessionId: 'B',
      chatId: 'old',
      title: 't',
      what: 'w',
      provider: 'claude',
    });
    mocks.runs.update(id, { state: 'paused', why: 'Ready for review', review: 'pending' });
    await restoreChats();
    expect(mocks.runs.get(id)).toMatchObject({ state: 'paused', review: 'pending', needsYou: true });
  });

  it('says a restored queued message was not sent when its prompt fails', async () => {
    mocks.saved = { chats: [{ sessionId: 'Q', crons: [], queued: [{ id: 'm1', text: 'push it' }] }] };
    const system = vi.fn();
    mocks.open.mockImplementation(async (sessionId: string) => ({
      id: 'q',
      state: { session: { sessionId } },
      prompt: async () => Promise.reject(new Error('No OpenRouter key')),
      system,
    }));
    await restoreChats();
    await Promise.resolve();
    expect(system).toHaveBeenCalledWith('Not sent: No OpenRouter key', true);
  });
});
