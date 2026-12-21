import { afterEach, describe, expect, it, vi } from 'bun:test';
import { edited, newCapture } from '../tasks/data/engine';
import { patchSQL, swapSQL, type SqlValue } from './localRows';
import { WIKI_TABLES } from './store';
import { TABLE_FIELDS, type ItemRow } from './sync';
import { stubGlobal, unstubAllGlobals } from '../../../../testing';

const times = (r: { field_times: string }) => JSON.parse(r.field_times);
const row = (over: Partial<ItemRow> = {}): ItemRow => ({
  ...newCapture('Call the bank', 'task', 'work', 1000),
  ...over,
});

describe('newCapture', () => {
  it('cuts a long title at 120 characters and moves the rest to the text', () => {
    const r = newCapture('x'.repeat(200), 'note', 'work', 1000);
    expect(r.title).toHaveLength(120);
    expect(r.text).toHaveLength(80);
    expect(r.status).toBe('note');
  });
});

describe('edited', () => {
  it('times only the patched fields and marks the row dirty', () => {
    const base = edited(row(), {}, 1000);
    const r = edited({ ...base, dirty: 0 }, { status: 'done' }, 3000);
    expect(times(r)).toMatchObject({ title: 1000, text: 1000, status: 3000 });
    expect(r).toMatchObject({ status: 'done', title: 'Call the bank', updated_at: 3000, dirty: 1 });
  });

  it('never moves updated_at backwards', () => {
    expect(edited(row({ updated_at: 5000 }), { title: 'x' }, 2000).updated_at).toBe(5000);
  });

  it('times an edit after the value it replaces when this clock is behind', () => {
    const r = edited(row({ field_times: '{"title":5000,"deleted":5000}' }), { title: 'x', deleted: 1 }, 2000);
    expect(times(r)).toEqual({ title: 5001, deleted: 5001 });
  });

  it('starts from empty times when field_times is damaged', () => {
    expect(times(edited(row({ field_times: 'nope' }), { rank: 1 }, 4000))).toEqual({ rank: 4000 });
  });
});

describe('patchSQL', () => {
  it('writes null for an undefined value and times deleted', () => {
    const p = patchSQL({ at: undefined, deleted: 1 })!;
    expect(p.params(7)).toEqual([null, 1, 7, 7]);
    expect(p.sql).toContain("'$.deleted', max(?");
  });

  it('times an edit after the value it replaces when this clock is behind', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    db.exec(
      `CREATE TABLE items (title TEXT, status TEXT, field_times TEXT); INSERT INTO items VALUES ('a', 'open', '{"title":5000}')`,
    );
    const p = patchSQL({ title: 'b', status: 'done' })!;
    db.prepare(`UPDATE items SET ${p.sql}`).run(...p.params(2000));
    expect(
      JSON.parse((db.prepare('SELECT field_times FROM items').get() as { field_times: string }).field_times),
    ).toEqual({ title: 5001, status: 2000 });
  });
});

describe('swapSQL', () => {
  const cols = ['version', 'updated_at', 'deleted', 'field_times', ...TABLE_FIELDS.items, 'dirty'];

  it('updates guarded by the local updated_at and field_times', () => {
    const local = row({ updated_at: 10, field_times: '{"title":10}' });
    const next = edited(local, { title: 'New' }, 20);
    const { sql, params } = swapSQL('items', next, local);
    expect(sql).toMatch(
      /^UPDATE items SET version = \?.* WHERE profile = \? AND id = \? AND updated_at = \? AND field_times = \?$/,
    );
    expect(params.slice(-4)).toEqual([local.profile, local.id, 10, '{"title":10}']);
    expect(params[cols.indexOf('title')]).toBe('New');
    expect(params[cols.indexOf('updated_at')]).toBe(20);
  });
});

describe('LocalStore', () => {
  afterEach(() => {
    vi.useRealTimers();
    unstubAllGlobals();
  });

  it('pulls everything again when a synced table is new', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    const create = (
      t: string,
    ) => `CREATE TABLE ${t} (id TEXT NOT NULL, profile TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0, field_times TEXT NOT NULL DEFAULT '{}', ${TABLE_FIELDS[t].join(', ')}, dirty INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (profile, id));`;
    db.exec(`CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO sync_state VALUES ('since', '50'), ('meeting_link_repulled', '1'), ('sample_cleared', '1'), ('sample_repulled', '1');`);
    for (const t of ['items', ...WIKI_TABLES].filter((t) => t !== 'briefs')) db.exec(create(t));
    const invoke = async (cmd: string, args: { sql?: string; params?: SqlValue[] } = {}): Promise<unknown> => {
      if (cmd === 'assistant_batch') return void db.exec(args.sql!);
      if (cmd === 'assistant_query') return db.prepare(args.sql!).all(...(args.params ?? []));
      if (cmd === 'assistant_exec') return Number(db.prepare(args.sql!).run(...(args.params ?? [])).changes);
      return '';
    };
    const target = { addEventListener() {}, removeEventListener() {} };
    stubGlobal('window', target);
    stubGlobal('document', { ...target, visibilityState: 'hidden' });
    stubGlobal('fetch', () => new Promise(() => {}));
    stubGlobal('setInterval', () => 0);
    const { LocalStore } = await import('./local');
    await new LocalStore(invoke as never).unlock();
    expect(db.prepare(`SELECT value FROM sync_state WHERE key = 'since'`).get()).toEqual({ value: '0' });
  });
});
