import { describe, expect, it, vi } from 'bun:test';
import type { Account } from '../../../shared/finance.js';
import { emptyMarket, type MarketData } from '../../../shared/market.js';
import { waitFor } from '../../../testing.js';

let accounts: Account[] = [];
let market: MarketData = emptyMarket();
const order: string[] = [];
let ibFails = false;
vi.mock('../agent/claude/ibSync.js', () => ({ syncIb: async () => { order.push('ib'); if (ibFails) throw new Error('down'); } }));
vi.mock('../agent/claude/marketSync.js', () => ({ syncMarket: async () => { order.push('market'); }, backfill: async () => undefined, searchSymbols: async () => [], refreshOptions: async () => null }));
vi.mock('./finance.js', () => ({ financeData: async () => ({ accounts }), financeRemote: () => '' }));
vi.mock('./market.js', () => ({ marketData: async () => market, addUserSymbol: async () => ({ added: [] }) }));
const { dailyDue, dailyTick, marketDue, marketTick, startSync, syncAll, syncing } = await import('./financeSync.js');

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

const synced = (lastRun: number, errorAt?: number): MarketData =>
  ({ ...emptyMarket(), sync: { lastRun, ...(errorAt ? { lastError: { message: 'x', at: errorAt } } : {}) } });

describe('marketDue', () => {
  // 2026-11-02 is a Monday, 11-07 a Saturday, 11-08 a Sunday.
  it('is due on weekdays from 22:30 until a market sync ran or failed since then', () => {
    expect(marketDue(synced(0), at(2, 22, 29))).toBe(false);
    expect(marketDue(synced(0), at(2, 22, 30))).toBe(true);
    expect(marketDue(synced(at(2, 18)), at(2, 22, 35))).toBe(true);
    expect(marketDue(synced(at(2, 22, 31)), at(2, 22, 35))).toBe(false);
    expect(marketDue(synced(at(1, 23), at(2, 22, 32)), at(2, 22, 35))).toBe(false);
    expect(marketDue(synced(0), at(6, 23))).toBe(true);
    expect(marketDue(synced(0), at(7, 23))).toBe(false);
    expect(marketDue(synced(0), at(8, 23))).toBe(false);
  });
});

describe('market tick', () => {
  it('runs once a weekday evening and waits while another sync runs', async () => {
    let runs = 0;
    const sync = async () => { runs++; };
    market = synced(0);
    expect(await marketTick(sync, at(16, 22, 25))).toBe(false);
    let finish = () => {};
    expect(startSync(() => new Promise<void>((r) => { finish = r; }), at(16, 22, 20)).syncing).toBe(true);
    expect(await marketTick(sync, at(16, 22, 31))).toBe(false);
    finish();
    await waitFor(() => expect(syncing()).toBe(false));
    expect(await marketTick(sync, at(16, 22, 36))).toBe(true);
    await waitFor(() => expect(syncing()).toBe(false));
    expect(await marketTick(sync, at(16, 22, 50))).toBe(false);
    expect(await marketTick(sync, at(17, 22, 31))).toBe(true);
    await waitFor(() => expect(syncing()).toBe(false));
    expect(runs).toBe(2);
  });
});

describe('syncAll', () => {
  it('runs the account sync, then the market sync even when the account sync failed', async () => {
    order.length = 0;
    await syncAll();
    ibFails = true;
    await syncAll();
    ibFails = false;
    expect(order).toEqual(['ib', 'market', 'ib', 'market']);
  });
});
