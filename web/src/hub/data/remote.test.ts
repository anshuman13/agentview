import { afterEach, describe, expect, it, vi } from 'bun:test';
import { RemoteStore } from './remote';
import { stubGlobal, unstubAllGlobals } from '../../../../testing';

async function freshStore() {
  return new RemoteStore();
}

// The cache module keeps its first open database, so every test shares one db that reads the current test's map.
let stored = new Map<string, unknown>();
let delays: number[] = [];
const db = {
  transaction: () => {
    const tx: Record<string, any> = {};
    let open = 0;
    let failed = false;
    const request = (run: () => unknown, delay: number) => {
      const req: Record<string, any> = {};
      open++;
      setTimeout(() => {
        if (failed) return --open === 0 ? tx.onerror?.() : undefined;
        try {
          req.result = run();
          req.onsuccess?.();
        } catch (e) {
          failed = true;
          tx.error = req.error = e;
        }
        if (--open === 0) failed ? tx.onerror?.() : tx.oncomplete?.();
      }, delay);
      return req;
    };
    tx.objectStore = () => ({
      get: (key: string) => request(() => stored.get(key), 0),
      getAll: (range: { lo: string; hi: string }) =>
        request(() => [...stored].filter(([k]) => k >= range.lo && k <= range.hi).map(([, v]) => v), 0),
      put: (value: unknown, key: string) =>
        request(() => void stored.set(key, structuredClone(value)), delays.shift() ?? 0),
      delete: (key: string) => request(() => void stored.delete(key), 0),
    });
    return tx;
  },
};

function fakeIndexedDb(next: number[]) {
  stored = new Map<string, unknown>();
  delays = next;
  stubGlobal('IDBKeyRange', { bound: (lo: string, hi: string) => ({ lo, hi }) });
  stubGlobal('indexedDB', {
    open: () => {
      const req: Record<string, any> = { result: db };
      setTimeout(() => req.onsuccess?.(), 0);
      return req;
    },
  });
  return stored;
}

const rowsOf = (stored: Map<string, unknown>, table: string) =>
  [...stored].filter(([k]) => k.startsWith(`row:${table}:`)).map(([, v]) => v as any);

function fakeDom() {
  const listeners = { window: new Set(), document: new Set() };
  const target = (set: Set<unknown>) => ({
    addEventListener: (_: string, fn: unknown) => set.add(fn),
    removeEventListener: (_: string, fn: unknown) => set.delete(fn),
  });
  stubGlobal('window', target(listeners.window));
  stubGlobal('document', { ...target(listeners.document), visibilityState: 'visible' });
  return listeners;
}

afterEach(() => {
  vi.useRealTimers();
  unstubAllGlobals();
});

type Internal = {
  since: number;
  save(table: string, ...keys: string[]): void;
  flush(): void;
  saving: Promise<void>;
  tables: Record<string, Map<string, any>>;
};

const taskRow = (id: string) => ({
  profile: 'work',
  id,
  version: 1,
  dirty: 0,
  updated_at: 1,
  field_times: '{}',
  title: id,
  status: 'open',
  deleted: 0,
});

describe('RemoteStore save', () => {
  it('keeps the latest since when an earlier write is slower', async () => {
    const stored = fakeIndexedDb([30, 0]);
    fakeDom();
    const store = await freshStore();
    const internal = store as unknown as Internal;
    internal.since = 1;
    internal.save('items');
    internal.flush();
    await new Promise((r) => setTimeout(r, 5));
    internal.since = 2;
    internal.save('items');
    internal.flush();
    await internal.saving;
    expect((stored.get('meta') as { since: number }).since).toBe(2);
    store.dispose();
  });

  it('keeps a row queued and the old since when its write fails', async () => {
    const stored = fakeIndexedDb([]);
    fakeDom();
    const store = await freshStore();
    const internal = store as unknown as Internal;
    await internal.saving;
    stored.clear();
    const set = stored.set.bind(stored);
    let fail = true;
    stored.set = (k, v) => {
      if (k.startsWith('row:items:') && fail) {
        fail = false;
        throw new Error('quota');
      }
      return set(k, v);
    };
    internal.since = 5;
    await store.capture('one', 'task', 'work');
    internal.flush();
    await internal.saving;
    expect(stored.has('meta')).toBe(false);
    internal.save('items');
    internal.flush();
    await internal.saving;
    expect([...stored.keys()].sort()).toEqual(['meta', expect.stringMatching(/^row:items:work:/)]);
    store.dispose();
  });

  it('saves rows applied before a pull fails', async () => {
    const stored = fakeIndexedDb([]);
    fakeDom();
    const pages = [{ version: 2, hasMore: true, changes: [{ table: 'items', ...taskRow('a') }] }, { nope: true }];
    stubGlobal('fetch', async () => ({ ok: true, json: async () => pages.shift() }));
    const store = await freshStore();
    const internal = store as unknown as Internal & { loaded: Promise<void>; syncOnce(): Promise<boolean> };
    await internal.loaded;
    await internal.saving;
    stored.clear();
    await expect(internal.syncOnce()).rejects.toThrow('Unexpected hub response');
    internal.flush();
    await internal.saving;
    expect(rowsOf(stored, 'items').map((r) => r.id)).toEqual(['a']);
    store.dispose();
  });

  it('never saves a since past rows it has not written', async () => {
    const stored = fakeIndexedDb([]);
    fakeDom();
    let release!: (v: unknown) => void;
    const pages: unknown[] = [
      { version: 2, hasMore: true, changes: [{ table: 'items', ...taskRow('a'), version: 2 }] },
      new Promise((r) => (release = r)),
    ];
    stubGlobal('fetch', async () => ({ ok: true, json: async () => pages.shift() }));
    const store = await freshStore();
    const internal = store as unknown as Internal & { loaded: Promise<void>; syncOnce(): Promise<boolean> };
    await internal.loaded;
    await internal.saving;
    stored.clear();
    const sync = internal.syncOnce();
    await new Promise((r) => setTimeout(r, 5));
    internal.save('meetings');
    internal.flush();
    await internal.saving;
    const since = (stored.get('meta') as { since: number } | undefined)?.since ?? 0;
    const items = rowsOf(stored, 'items');
    expect(since < 2 || items.some((r) => r.id === 'a')).toBe(true);
    release({ version: 3, changes: [] });
    await sync;
    store.dispose();
    await internal.saving;
  });

  it('pulls everything again when the cache was written with other columns', async () => {
    const stored = fakeIndexedDb([]);
    stored.set('meta', { since: 7 });
    for (const t of ['items', 'facts', 'pages', 'meetings', 'actions', 'jobs', 'runs', 'chats', 'briefs'])
      stored.set(`table:${t}`, []);
    fakeDom();
    const store = await freshStore();
    const internal = store as unknown as Internal & { loaded: Promise<void> };
    await internal.loaded;
    expect(internal.since).toBe(0);
    store.dispose();
  });

  it('never writes a clean row over a dirty one another tab stored', async () => {
    const stored = fakeIndexedDb([]);
    fakeDom();
    const store = await freshStore();
    const internal = store as unknown as Internal & { loaded: Promise<void>; applySynced(c: unknown): void };
    await internal.loaded;
    await internal.saving;
    const theirs = { ...taskRow('a'), dirty: 1, updated_at: 5, title: 'offline edit' };
    stored.set('row:items:work:a', theirs);
    internal.applySynced({ table: 'items', ...taskRow('a'), version: 2 });
    internal.flush();
    await internal.saving;
    expect(rowsOf(stored, 'items')).toEqual([theirs]);
    store.dispose();
  });

  it('writes its own synced row over the dirty copy it stored', async () => {
    const stored = fakeIndexedDb([]);
    fakeDom();
    const store = await freshStore();
    const internal = store as unknown as Internal & { loaded: Promise<void> };
    await internal.loaded;
    const row = await store.capture('one', 'task', 'work');
    internal.flush();
    await internal.saving;
    expect(rowsOf(stored, 'items')[0].dirty).toBe(1);
    const key = `work:${row.id}`;
    internal.tables.items.set(key, { ...internal.tables.items.get(key), dirty: 0 });
    internal.save('items', key);
    internal.flush();
    await internal.saving;
    expect(rowsOf(stored, 'items')[0].dirty).toBe(0);
    store.dispose();
  });

  it('reads the old single-key layout once and migrates it', async () => {
    const stored = fakeIndexedDb([]);
    stored.set('snapshot', {
      since: 7,
      tables: { items: [taskRow('a')], meetings: [{ ...taskRow('m'), title: 'x' }] },
    });
    fakeDom();
    const store = await freshStore();
    const internal = store as unknown as Internal & { loaded: Promise<void> };
    await internal.loaded;
    await internal.saving;
    expect(store.snapshot().items.map((r) => r.id)).toEqual(['a']);
    expect(store.snapshot().meetings).toHaveLength(1);
    expect(stored.has('snapshot')).toBe(false);
    expect((stored.get('meta') as { since: number }).since).toBe(7);
    expect(rowsOf(stored, 'items')).toHaveLength(1);
    expect([...stored.keys()].some((k) => k.startsWith('table:'))).toBe(false);
    store.dispose();
  });
});
