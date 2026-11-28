import { describe, expect, it, vi } from 'bun:test';
import type { Account } from '../../../shared/finance.js';
import { waitFor } from '../../../testing.js';

let accounts: Account[] = [];
vi.mock('../agent/claude/ibSync.js', () => ({ syncIb: async () => undefined }));
vi.mock('./finance.js', () => ({ financeData: async () => ({ accounts }), financeRemote: () => '' }));
const { dailyDue, dailyTick, startSync, syncing } = await import('./financeSync.js');

const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).getTime();
const account = (source: string, updatedAt: number, errorAt?: number): Account =>
  ({ id: 'U1', name: 'U1', baseCurrency: 'NOK', updatedAt, source, ...(errorAt ? { lastError: { message: 'x', at: errorAt } } : {}) });

describe('dailyDue', () => {
  it('is due from 07:00 until a sync ran or failed today', () => {
    expect(dailyDue([], at(2, 6, 59))).toBe(false);
    expect(dailyDue([], at(2, 7, 0))).toBe(true);
    expect(dailyDue([account('IB sync', at(1, 9))], at(2, 8))).toBe(true);
    expect(dailyDue([account('IB sync', at(2, 7, 5))], at(2, 8))).toBe(false);
    expect(dailyDue([account('IB sync', at(2, 6, 30))], at(2, 8))).toBe(true);
    expect(dailyDue([account('statement.csv', at(2, 7, 5))], at(2, 8))).toBe(true);
    expect(dailyDue([account('statement.csv', at(1, 9), at(2, 7, 10))], at(2, 8))).toBe(false);
  });
});

describe('daily tick', () => {
  it('runs once a day after 07:00', async () => {
    let runs = 0;
    const sync = async () => { runs++; };
    accounts = [];
    expect(await dailyTick(sync, at(3, 6, 55))).toBe(false);
    expect(await dailyTick(sync, at(3, 7, 2))).toBe(true);
    await waitFor(() => expect(syncing()).toBe(false));
    expect(await dailyTick(sync, at(3, 9))).toBe(false);
    expect(await dailyTick(sync, at(4, 7, 1))).toBe(true);
    await waitFor(() => expect(syncing()).toBe(false));
    expect(runs).toBe(2);
  });
});

describe('startSync', () => {
  it('runs at most once per 10 minutes and says when one is running', async () => {
    let finish = () => {};
    const sync = () => new Promise<void>((r) => { finish = r; });
    expect(startSync(sync, at(10, 12))).toEqual({ syncing: true, message: 'Syncing' });
    expect(startSync(sync, at(10, 12, 1))).toEqual({ syncing: true, message: 'Already syncing' });
    finish();
    await waitFor(() => expect(syncing()).toBe(false));
    expect(startSync(sync, at(10, 12, 9))).toEqual({ syncing: false, message: 'Synced less than 10 minutes ago' });
    expect(startSync(sync, at(10, 12, 10))).toEqual({ syncing: true, message: 'Syncing' });
    finish();
    await waitFor(() => expect(syncing()).toBe(false));
  });
});
