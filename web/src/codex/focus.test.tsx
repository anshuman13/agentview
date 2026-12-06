import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import * as data from './data';
import * as api from '../app/api';
import type { ItemRow } from './data/sync';

const items: ItemRow[] = [];
const pushes: unknown[] = [];

const react = createRequire(import.meta.url)('react') as typeof import('react');
vi.mock('react', () => ({
  ...react,
  useSyncExternalStore: (subscribe: never, get: () => unknown) => react.useSyncExternalStore(subscribe, get, get),
}));
vi.mock('./data', () => ({
  ...data,
  useAssistantTable: () => items,
  assistantStore: () => ({ snapshot: () => ({ phase: 'locked' }) }),
}));
vi.mock('../app/api', () => ({
  ...api,
  fetchJson: (_url: string, init?: RequestInit) => {
    pushes.push(init?.body ? JSON.parse(String(init.body)) : null);
    return Promise.resolve({});
  },
}));

const { FocusBar, startFocus } = await import('./focus');
const { stubGlobal, unstubAllGlobals } = await import('../../../testing');

describe('focus timer', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    items.length = 0;
    pushes.length = 0;
  });
  afterEach(() => unstubAllGlobals());

  it('names and estimates a text-only task from its shown title', () => {
    const row = {
      id: 't1',
      profile: 'work',
      title: null,
      text: 'Draft the Q3 memo ~30m\nfor Kim',
      status: 'open',
    } as unknown as ItemRow;
    items.push(row);
    startFocus(row);
    const html = renderToStaticMarkup(<FocusBar />);
    expect(html).toContain('Draft the Q3 memo');
    expect(html).not.toContain('Untitled');
    expect(html).toContain('/ 30m');
    startFocus(row, 25);
    expect(pushes.at(-1)).toMatchObject({ title: 'Draft the Q3 memo ~30m' });
  });
});
