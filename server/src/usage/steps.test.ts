import { Database } from 'bun:sqlite';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { STATE_DIR } from '../agent/claude/accounts.js';
import { inputHash, isRetry, recordStep, recordTurn, type Step } from './steps.js';
import { closeStore } from './store.js';

const reset = () => {
  closeStore();
  for (const f of ['usage.db', 'usage.db-wal', 'usage.db-shm']) rmSync(path.join(STATE_DIR, f), { force: true, recursive: true });
};
beforeEach(reset);
afterAll(reset);

const rows = (table: string) => {
  closeStore();
  const db = new Database(path.join(STATE_DIR, 'usage.db'), { readonly: true });
  const r = db.query(`SELECT * FROM ${table} ORDER BY started`).all() as Record<string, unknown>[];
  db.close();
  return r;
};

const hash = inputHash({ command: 'ls', cwd: '/tmp' });
const step = (id: string, over: Partial<Step> = {}): Step => ({ id, chat: 'c1', tool: 'Bash', started: 1000, ended: 2000, ok: true, inputHash: hash, ...over });
const MIN = 60_000;

describe('inputHash', () => {
  it('ignores key order', () => {
    expect(inputHash({ cwd: '/tmp', command: 'ls' })).toBe(hash);
    expect(inputHash({ command: 'pwd', cwd: '/tmp' })).not.toBe(hash);
  });
});

describe('isRetry', () => {
  it('needs an earlier failed step within 10 minutes', () => {
    expect(isRetry(null, 1000)).toBe(false);
    expect(isRetry({ ok: false, stopped: false, ended: 0 }, 10 * MIN)).toBe(true);
    expect(isRetry({ ok: false, stopped: false, ended: 0 }, 10 * MIN + 1)).toBe(false);
    expect(isRetry({ ok: true, stopped: false, ended: 0 }, MIN)).toBe(false);
    expect(isRetry({ ok: false, stopped: true, ended: 0 }, MIN)).toBe(false);
  });
});

describe('recordStep', () => {
  it('stores one row per event id', () => {
    expect(recordStep(step('e1', { folder: '/p', account: 'main', provider: 'claude' }))).toBe(true);
    expect(recordStep(step('e1', { started: 5000 }))).toBe(false);
    expect(rows('steps')).toEqual([
      { id: 'e1', chat: 'c1', folder: '/p', account: 'main', provider: 'claude', tool: 'Bash', started: 1000, ended: 2000, ok: 1, stopped: 0, retry: 0, error: null, input_hash: hash, backfilled: 0 },
    ]);
  });

  it('marks a retry of a failed step in the same chat within 10 minutes', () => {
    recordStep(step('a', { ok: false, error: `exit 1\n${'x'.repeat(10)}` }));
    recordStep(step('b', { started: 2000 + 5 * MIN, ended: 3000 + 5 * MIN }));
    recordStep(step('c', { chat: 'c2', started: 2000 + MIN, ended: 2000 + MIN }));
    recordStep(step('d', { ok: false, started: 4000 + 5 * MIN, ended: 4000 + 5 * MIN }));
    recordStep(step('e', { started: 4000 + 16 * MIN, ended: 4000 + 16 * MIN }));
    recordStep(step('f', { started: 4000 + 17 * MIN, ended: 4000 + 17 * MIN }));
    const r = Object.fromEntries(rows('steps').map((s) => [s.id, s.retry]));
    expect(r).toEqual({ a: 0, b: 1, c: 0, d: 0, e: 0, f: 0 });
  });

  it('keeps the first error line up to 200 characters', () => {
    recordStep(step('a', { ok: false, error: `${'y'.repeat(300)}\nsecond` }));
    expect(rows('steps')[0].error).toBe('y'.repeat(200));
  });

  it('counts a stopped step as stopped, not as an error', () => {
    recordStep(step('a', { ok: false, stopped: true, error: 'Interrupted' }));
    recordStep(step('b', { started: 3000, ended: 3000 }));
    expect(rows('steps').map((s) => [s.id, s.ok, s.stopped, s.error, s.retry])).toEqual([
      ['a', 0, 1, null, 0],
      ['b', 1, 0, null, 0],
    ]);
  });

  it('logs a write error and does not throw', () => {
    mkdirSync(path.join(STATE_DIR, 'usage.db'), { recursive: true });
    const log = spyOn(console, 'error').mockImplementation(() => {});
    expect(recordStep(step('a'))).toBe(false);
    expect(recordTurn({ id: 't', chat: 'c1', started: 0, ended: 1, ok: true })).toBe(false);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});

describe('recordTurn', () => {
  it('stores one row per turn id', () => {
    expect(recordTurn({ id: 't1', chat: 'c1', folder: '/p', started: 100, ended: 900, ok: false })).toBe(true);
    expect(recordTurn({ id: 't1', chat: 'c1', started: 100, ended: 950, ok: true })).toBe(false);
    expect(rows('turns')).toEqual([{ id: 't1', chat: 'c1', folder: '/p', started: 100, ended: 900, ok: 0, backfilled: 0 }]);
  });
});
