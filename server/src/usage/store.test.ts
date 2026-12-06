import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { STATE_DIR } from '../config.js';
import { Database } from 'bun:sqlite';
import {
  callsSince,
  closeStore,
  getMeta,
  latestSample,
  pruneSamples,
  samplesSince,
  saveCall,
  saveCalls,
  saveSample,
  setMeta,
  tokensByChat,
  tokensByDay,
  type CallRow,
} from './store.js';

const reset = () => {
  closeStore();
  for (const f of ['usage.db', 'usage.db-wal', 'usage.db-shm']) rmSync(path.join(STATE_DIR, f), { force: true });
};
beforeEach(reset);
afterAll(reset);

const at = (s: string) => new Date(s).getTime();
const call = (id: string, when: string, n: number, extra: Partial<CallRow> = {}): CallRow => ({
  id,
  at: at(when),
  account: 'main',
  chat: 's1',
  model: 'claude-opus',
  input: n,
  output: n * 2,
  cacheWrite: n * 3,
  cacheRead: n * 4,
  ...extra,
});

describe('usage store', () => {
  it('saves windows and model buckets and returns the latest sample', () => {
    saveSample(
      'main',
      {
        rate_limits: {
          five_hour: { utilization: 10, resets_at: null },
          seven_day: { utilization: 5, resets_at: null },
        },
      },
      1000,
    );
    saveSample(
      'main',
      {
        rate_limits: {
          five_hour: { utilization: 42.4, resets_at: '2026-11-26T12:00:00Z' },
          seven_day: { utilization: 17.6, resets_at: '2026-11-30T08:00:00Z' },
          seven_day_opus: { utilization: 3, resets_at: null },
          seven_day_sonnet: { utilization: null, resets_at: null },
          model_scoped: [{ display_name: 'Fable', utilization: 60, resets_at: '2026-11-29T00:00:00Z' }],
        },
      },
      2000,
    );
    expect(latestSample('main')).toEqual({
      at: 2000,
      fiveHour: { pct: 42, resetsAt: at('2026-11-26T12:00:00Z') },
      week: { pct: 18, resetsAt: at('2026-11-30T08:00:00Z') },
      models: expect.arrayContaining([
        { name: 'seven_day_opus', pct: 3, resetsAt: null },
        { name: 'Fable', pct: 60, resetsAt: at('2026-11-29T00:00:00Z') },
      ]),
    });
    expect(latestSample('main')?.models).toHaveLength(2);
    expect(latestSample('alt')).toBe(null);
    expect(samplesSince('main', 1500)).toEqual([{ at: 2000, fiveHour: 42.4, week: 17.6 }]);
  });

  it('saves extra usage for an account without 5h or weekly windows', () => {
    saveSample(
      'alt2',
      {
        rate_limits: {
          extra_usage: {
            is_enabled: true,
            monthly_limit: 500,
            used_credits: 120.5,
            utilization: 24.1,
            currency: 'USD',
          },
        },
      },
      3000,
    );
    expect(latestSample('alt2')).toEqual({
      at: 3000,
      models: [],
      extra: { enabled: true, limit: 500, used: 120.5, pct: 24.1, currency: 'USD' },
    });
    expect(samplesSince('alt2', 0)).toEqual([{ at: 3000 }]);
  });

  // bun test runs in UTC while SQLite uses the system zone, so calls sit mid-day.
  it('stores each message id once and sums tokens per local day', () => {
    expect(saveCall(call('m1', '2026-11-25T10:00:00', 1))).toBe(true);
    expect(saveCall(call('m1', '2026-11-25T10:00:00', 1))).toBe(false);
    expect(
      saveCalls([
        call('m1', '2026-11-25T10:00:00', 1),
        call('m2', '2026-11-25T14:00:00', 10),
        call('m3', '2026-11-26T11:00:00', 100, { guessed: true }),
      ]),
    ).toBe(2);
    saveCall(call('m4', '2026-11-26T12:00:00', 1000, { account: 'alt' }));
    saveCall(call('m0', '2026-11-20T10:00:00', 7));
    expect(tokensByDay('main', at('2026-11-24T00:00:00'))).toEqual([
      { day: '2026-11-25', input: 11, output: 22, cacheWrite: 33, cacheRead: 44 },
      { day: '2026-11-26', input: 100, output: 200, cacheWrite: 300, cacheRead: 400 },
    ]);
    expect(tokensByDay('alt', 0)).toEqual([
      { day: '2026-11-26', input: 1000, output: 2000, cacheWrite: 3000, cacheRead: 4000 },
    ]);
  });

  it('sums tokens per session across accounts for the sessions asked', () => {
    saveCalls([
      call('m1', '2026-11-25T10:00:00', 1),
      call('m2', '2026-11-26T10:00:00', 10, { account: 'codex', provider: 'codex' }),
      call('m3', '2026-11-26T11:00:00', 100, { chat: 's2' }),
      call('m4', '2026-11-26T12:00:00', 1000, { chat: 's3' }),
    ]);
    const got = tokensByChat(['s1', 's2', 'none']);
    expect([...got.keys()].sort()).toEqual(['s1', 's2']);
    expect(got.get('s1')).toEqual({ input: 11, output: 22, cacheWrite: 33, cacheRead: 44 });
    expect(got.get('s2')).toEqual({ input: 100, output: 200, cacheWrite: 300, cacheRead: 400 });
    expect(tokensByChat([]).size).toBe(0);
  });

  it('keeps meta values', () => {
    expect(getMeta('backfilled_at')).toBe(null);
    setMeta('backfilled_at', '1');
    setMeta('backfilled_at', '2');
    expect(getMeta('backfilled_at')).toBe('2');
  });

  it('stores provider and reasoning for Claude and Codex calls', () => {
    saveCall(call('c1', '2026-11-25T10:00:00', 1));
    saveCall(
      call('x1', '2026-11-25T11:00:00', 5, { account: 'codex', provider: 'codex', model: 'gpt-5.5', reasoning: 9 }),
    );
    expect(callsSince('main', 0)).toEqual([
      { ...call('c1', '2026-11-25T10:00:00', 1), provider: 'claude', reasoning: 0, guessed: false },
    ]);
    expect(callsSince('codex', 0)).toEqual([
      {
        ...call('x1', '2026-11-25T11:00:00', 5),
        account: 'codex',
        provider: 'codex',
        model: 'gpt-5.5',
        reasoning: 9,
        guessed: false,
      },
    ]);
  });

  it('migrates an old calls table and keeps its rows', () => {
    mkdirSync(STATE_DIR, { recursive: true });
    const old = new Database(path.join(STATE_DIR, 'usage.db'));
    old.exec(
      'CREATE TABLE calls(id TEXT PRIMARY KEY, at INTEGER, account TEXT, chat TEXT, model TEXT, input INTEGER, output INTEGER, cache_write INTEGER, cache_read INTEGER, guessed INTEGER)',
    );
    old.query("INSERT INTO calls VALUES ('o1', 5, 'alt', 's1', 'claude-opus', 1, 2, 3, 4, 0)").run();
    old.close();
    expect(callsSince('alt', 0)).toEqual([
      {
        id: 'o1',
        at: 5,
        account: 'alt',
        provider: 'claude',
        chat: 's1',
        model: 'claude-opus',
        input: 1,
        output: 2,
        cacheWrite: 3,
        cacheRead: 4,
        reasoning: 0,
        guessed: false,
      },
    ]);
    closeStore();
    expect(callsSince('alt', 0)).toHaveLength(1);
  });
});

describe('pruneSamples', () => {
  const DAY = 86_400_000;
  const now = at('2026-12-01T00:00:00Z');
  const raw = { rate_limits: { five_hour: { utilization: 10, resets_at: null } } };
  const rows = (sql: string) => {
    closeStore();
    const d = new Database(path.join(STATE_DIR, 'usage.db'), { readonly: true });
    const r = d.query(sql).all();
    d.close();
    return r;
  };

  it('drops raw JSON after a week and whole samples after a year', () => {
    saveSample('main', raw, now - 400 * DAY);
    saveSample('main', raw, now - 30 * DAY);
    saveSample('main', raw, now - DAY);
    pruneSamples(now);
    expect(rows('SELECT at, raw IS NULL AS gone FROM samples ORDER BY at')).toEqual([
      { at: now - 30 * DAY, gone: 1 },
      { at: now - DAY, gone: 0 },
    ]);
    expect(rows('SELECT count(*) AS n FROM windows')).toEqual([{ n: 2 }]);
    expect(samplesSince('main', now - 31 * DAY)).toEqual([
      { at: now - 30 * DAY, fiveHour: 10 },
      { at: now - DAY, fiveHour: 10 },
    ]);
  });
});
