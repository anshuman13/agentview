import { describe, it, expect } from 'bun:test';
import { FIELDS, rowToChange, mergeIncoming, type Change, type ItemRow, type PulledChange } from './sync';
import { runSync } from '../tasks/data/engine';

const empty = Object.fromEntries(FIELDS.map((f) => [f, null]));

function localRow(over: Record<string, unknown> = {}) {
  return {
    id: 'id1',
    profile: 'work',
    version: 1,
    updated_at: 1000,
    deleted: 0,
    dirty: 0,
    field_times: '{}',
    ...empty,
    ...over,
  } as ItemRow;
}

function hubChange(over: Record<string, unknown> = {}, fields: Record<string, unknown> = {}) {
  return {
    table: 'items',
    id: 'id1',
    profile: 'work',
    deleted: false,
    updated_at: 1000,
    version: 2,
    field_times: {},
    ...over,
    fields: { ...empty, ...fields },
  } as PulledChange;
}

describe('rowToChange', () => {
  it('sends only fields with a local field time', () => {
    const row = localRow({ title: 'Task', text: 'Body', status: 'open', field_times: '{"title":900,"status":950}' });
    expect(rowToChange(row)).toEqual({
      table: 'items',
      id: 'id1',
      profile: 'work',
      updated_at: 1000,
      fields: { title: 'Task', status: 'open' },
      field_times: { title: 900, status: 950 },
    });
  });

  it('omits deleted unless its field time is set', () => {
    expect(rowToChange(localRow({ deleted: 1, field_times: '{"title":900}' }))).not.toHaveProperty('deleted');
    expect(rowToChange(localRow({ deleted: 0 }))).not.toHaveProperty('deleted');
  });

  it('sends deleted with its own time as updated_at', () => {
    const change = rowToChange(
      localRow({ deleted: 1, updated_at: 3000, field_times: '{"deleted":2000,"title":3000}' }),
    );
    expect(change.deleted).toBe(true);
    expect(change.updated_at).toBe(2000);
    expect(change.field_times).toEqual({ title: 3000 });
  });
});

describe('mergeIncoming', () => {
  it('takes the hub value on a tie, as the hub keeps the value it stored first', () => {
    const merged = mergeIncoming(
      localRow({ title: 'Local', dirty: 0, field_times: '{"title":1000}' }),
      hubChange({ field_times: { title: 1000 } }, { title: 'Hub' }),
    );
    expect(merged.title).toBe('Hub');
    expect(merged.dirty).toBe(0);
  });

  it('merges each field on its own time', () => {
    const merged = mergeIncoming(
      localRow({
        title: 'Local title',
        text: 'Local text',
        updated_at: 2000,
        field_times: '{"title":2000,"text":1500}',
      }),
      hubChange(
        { updated_at: 1800, field_times: { title: 1800, text: 1800, status: 1800 } },
        { title: 'Hub title', text: 'Hub text', status: 'open' },
      ),
    );
    expect(merged.title).toBe('Local title');
    expect(merged.text).toBe('Hub text');
    expect(merged.status).toBe('open');
    expect(merged.field_times).toEqual({
      title: 2000,
      text: 1800,
      status: 1800,
      source: 1800,
      source_url: 1800,
      people: 1800,
      at: 1800,
      meeting_id: 1800,
      rolls: 1800,
      rolled_from: 1800,
      rank: 1800,
      draft: 1800,
      spent: 1800,
      time_log: 1800,
      goal: 1800,
      priority: 1800,
      tags: 1800,
      remind: 1800,
      assignee: 1800,
      snoozed_until: 1800,
      board: 1800,
      board_order: 1800,
      repo: 1800,
      est_tokens: 1800,
      spec: 1800,
      chats: 1800,
      solutions: 1800,
      group_name: 1800,
    });
    expect(merged.dirty).toBe(1);
  });

  it('sets updated_at to the max of local and incoming', () => {
    const local = localRow({ updated_at: 3000, field_times: '{"title":3000}' });
    expect(mergeIncoming(local, hubChange({ updated_at: 1500 })).updated_at).toBe(3000);
    expect(mergeIncoming(local, hubChange({ updated_at: 4000 })).updated_at).toBe(4000);
  });

  it('keeps a newer local delete', () => {
    const merged = mergeIncoming(
      localRow({ deleted: 1, field_times: '{"deleted":1500}' }),
      hubChange({ updated_at: 1000 }),
    );
    expect(merged.deleted).toBe(1);
    expect(merged.field_times.deleted).toBe(1500);
    expect(merged.dirty).toBe(1);
  });

  it('takes a newer hub undelete', () => {
    const merged = mergeIncoming(
      localRow({ deleted: 1, field_times: '{"deleted":1500}' }),
      hubChange({ updated_at: 2000, deleted: false, field_times: { deleted: 2000 } }),
    );
    expect(merged.deleted).toBe(0);
    expect(merged.field_times.deleted).toBe(2000);
    expect(merged.dirty).toBe(0);
  });
});

describe('wiki tables', () => {
  const fact = {
    id: 'f1',
    profile: 'work' as const,
    version: 0,
    updated_at: 2000,
    deleted: 0,
    dirty: 1,
    field_times: '{"contested":2000}',
    text: 'Budgets reset monthly',
    contested: '{"by":"you"}',
  };

  it('sends only the timed fields of a wiki row with its table', () => {
    expect(rowToChange(fact, 'facts')).toEqual({
      table: 'facts',
      id: 'f1',
      profile: 'work',
      updated_at: 2000,
      fields: { contested: '{"by":"you"}' },
      field_times: { contested: 2000 },
    });
  });

  it('merges a pulled wiki row on the fields of its table', () => {
    const change: PulledChange = {
      table: 'facts',
      id: 'f1',
      profile: 'work',
      version: 7,
      deleted: false,
      updated_at: 1500,
      fields: { text: 'Budgets reset weekly', contested: null, page_id: 'p1' },
      field_times: { text: 1500, contested: 1500, page_id: 1500 },
    };
    const merged = mergeIncoming<typeof fact>(fact, change) as unknown as Record<string, unknown>;
    expect(merged).toMatchObject({
      text: 'Budgets reset weekly',
      contested: '{"by":"you"}',
      page_id: 'p1',
      version: 7,
      dirty: 1,
    });
    expect(merged).not.toHaveProperty('title');
  });

  it('pushes rows from every table and applies known tables only', async () => {
    const posted: Change[] = [];
    const applied: string[] = [];
    await runSync({
      active: () => true,
      since: async () => 0,
      saveSince: async () => {},
      dirty: async () => [{ table: 'facts', row: fact }],
      post: async (_since, changes) => {
        posted.push(...changes);
        const base = {
          profile: 'work' as const,
          version: 1,
          deleted: false,
          updated_at: 1,
          fields: {},
          field_times: {},
        };
        return {
          version: 1,
          changes: [
            { ...base, table: 'pages', id: 'p1' },
            { ...base, table: 'secrets', id: 's1' },
          ],
        };
      },
      clean: async () => {},
      apply: async (c) => void applied.push(c.table),
    });
    expect(posted.map((c) => c.table)).toEqual(['facts']);
    expect(applied).toEqual(['pages']);
  });

  it('follows a hub that starts over below the saved version', async () => {
    const base = {
      table: 'items',
      profile: 'work' as const,
      deleted: false,
      updated_at: 1,
      fields: {},
      field_times: {},
    };
    const pages = [
      { version: 1, hasMore: true, changes: [{ ...base, id: 'a', version: 1 }] },
      { version: 2, changes: [{ ...base, id: 'b', version: 2 }] },
    ];
    const sent: number[] = [];
    const saved: number[] = [];
    const applied: string[] = [];
    await runSync({
      active: () => true,
      since: async () => 500,
      saveSince: async (s) => void saved.push(s),
      dirty: async () => [],
      post: async (since) => (sent.push(since), pages.shift()!),
      clean: async () => {},
      apply: async (c) => void applied.push(c.id),
    });
    expect(sent).toEqual([500, 1]);
    expect(saved).toEqual([1, 2]);
    expect(applied).toEqual(['a', 'b']);
  });

  it('pushes 250 dirty rows in batches of at most 100', async () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({
      table: 'items',
      row: localRow({ id: `r${i}`, dirty: 1, title: 'T', field_times: '{"title":900}' }),
    }));
    const sizes: number[] = [];
    const cleaned: string[] = [];
    const applied: string[] = [];
    const saved: number[] = [];
    const base = {
      table: 'items',
      profile: 'work' as const,
      deleted: false,
      updated_at: 1,
      fields: {},
      field_times: {},
    };
    await runSync({
      active: () => true,
      since: async () => 0,
      saveSince: async (s) => void saved.push(s),
      dirty: async () => rows,
      post: async (_since, changes) => (
        sizes.push(changes.length),
        { version: sizes.length, changes: [{ ...base, id: `in${sizes.length}`, version: sizes.length }] }
      ),
      clean: async (d) => void cleaned.push(d.row.id),
      apply: async (c) => void applied.push(c.id),
    });
    expect(sizes).toEqual([100, 100, 50]);
    expect(cleaned).toHaveLength(250);
    expect(applied).toEqual(['in3']);
    expect(saved).toEqual([3]);
  });
});

describe('parking rejected rows', () => {
  const bad = (over: Record<string, unknown> = {}) => ({
    table: 'items',
    row: localRow({ id: 'bad', dirty: 1, title: 'T', field_times: '{"title":900}', ...over }),
  });
  const good = { table: 'items', row: localRow({ id: 'good', dirty: 1, title: 'G', field_times: '{"title":900}' }) };

  function harness(rows: () => { table: string; row: ItemRow }[]) {
    const posted: string[][] = [];
    const cleaned: string[] = [];
    const parked: string[][] = [];
    const rejects = new Map<string, number>();
    const run = () =>
      runSync({
        active: () => true,
        since: async () => 0,
        saveSince: async () => {},
        dirty: async () => rows().filter((d) => !cleaned.includes(d.row.id)),
        post: async (_since, changes) => {
          posted.push(changes.map((c) => c.id));
          return {
            version: 1,
            changes: [],
            rejected: changes
              .filter((c) => c.id.startsWith('bad'))
              .map((c) => ({ table: 'items', id: c.id, reason: `no ${c.id}` })),
          };
        },
        clean: async (d) => void cleaned.push(d.row.id),
        apply: async () => {},
        rejects,
        parked: (r) => void parked.push(r.map((d) => d.row.id)),
      });
    return { run, posted, cleaned, parked, rejects };
  }

  it('parks a row on its third reject and stops sending it', async () => {
    let current = bad();
    const h = harness(() => [current, good]);
    await expect(h.run()).rejects.toThrow('1 change rejected: no bad');
    await expect(h.run()).rejects.toThrow('1 change rejected: no bad');
    expect(h.posted).toEqual([['bad', 'good'], ['bad']]);
    await expect(h.run()).resolves.toBe(true);
    expect(h.parked).toEqual([['bad']]);
    await expect(h.run()).resolves.toBe(false);
    expect(h.posted[3]).toEqual([]);
    expect(h.cleaned).toEqual(['good']);
    expect(h.parked).toHaveLength(1);
    current = bad({ updated_at: 2000 });
    await expect(h.run()).rejects.toThrow('1 change rejected: no bad');
    expect(h.posted[4]).toEqual(['bad']);
  });

  it('drops the count of a row accepted after rejects', async () => {
    const h = harness(() => [good]);
    h.rejects.set('items|work|good|1000|{"title":900}', 2);
    await h.run();
    expect(h.rejects.size).toBe(0);
    expect(h.cleaned).toEqual(['good']);
  });

  it('reports only the non-parked rejects in the error', async () => {
    const h = harness(() => [bad(), bad({ id: 'bad2' })]);
    h.rejects.set('items|work|bad|1000|{"title":900}', 2);
    await expect(h.run()).rejects.toThrow('1 change rejected: no bad2');
    expect(h.parked).toEqual([['bad']]);
  });
});
