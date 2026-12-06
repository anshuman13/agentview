import { afterEach, beforeEach, describe, expect, it, setSystemTime, vi } from 'bun:test';
import * as data from './data';
import type { ItemRow } from './data/sync';

const pushes: unknown[] = [];
const updates: unknown[] = [];
const hub = { phase: 'ready', items: [] as ItemRow[] };

vi.mock('./codexApi', () => ({
  postFocus: (body: unknown) => {
    pushes.push(body);
    return Promise.resolve({});
  },
  deleteFocus: () => {
    pushes.push('stop');
    return Promise.resolve({});
  },
}));
vi.mock('./data', () => ({
  ...data,
  assistantStore: () => ({
    snapshot: () => hub,
    update: (_row: ItemRow, patch: unknown) => {
      updates.push(patch);
      return Promise.resolve();
    },
  }),
}));

const { startFocus, stopFocus } = await import('./focus');
const { stubGlobal, unstubAllGlobals } = await import('../../../testing');

const row = {
  id: 't1',
  profile: 'work',
  title: null,
  text: 'Draft the Q3 memo ~30m\nfor Kim',
  status: 'open',
  spent: 10,
} as unknown as ItemRow;
const saved = new Map<string, string>();
const focus = () => JSON.parse(saved.get('codex-focus') ?? 'null');

describe('startFocus', () => {
  beforeEach(() => {
    saved.clear();
    stubGlobal('localStorage', {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => void saved.set(k, v),
      removeItem: (k: string) => void saved.delete(k),
    });
    setSystemTime(new Date('2026-12-06T10:00:00Z'));
    Object.assign(hub, { phase: 'ready', items: [row] });
    pushes.length = 0;
    updates.length = 0;
  });
  afterEach(() => {
    stopFocus();
    setSystemTime();
    unstubAllGlobals();
  });

  it('names a text-only task by its shown title and pushes the end of a timed focus', () => {
    startFocus(row, 25);
    const start = Date.now();
    expect(focus()).toEqual({
      profile: 'work',
      id: 't1',
      title: 'Draft the Q3 memo ~30m',
      start,
      end: start + 25 * 60_000,
    });
    expect(pushes).toEqual([{ title: 'Draft the Q3 memo ~30m', end: start + 25 * 60_000 }]);
  });

  it('clears the server push for an open-ended focus', () => {
    startFocus(row);
    expect(focus().end).toBeUndefined();
    expect(pushes).toEqual(['stop']);
  });

  it('logs the minutes of the running focus when the next one starts, capped at 25 for a timed one', () => {
    startFocus(row, 25);
    setSystemTime(new Date('2026-12-06T10:40:00Z'));
    startFocus(row);
    expect(updates).toEqual([expect.objectContaining({ spent: 35 })]);
  });

  it('keeps the timer when the hub is locked', () => {
    startFocus(row);
    hub.phase = 'locked';
    pushes.length = 0;
    stopFocus();
    expect(focus()).not.toBeNull();
    expect(pushes).toEqual([]);
    hub.phase = 'ready';
  });
});
