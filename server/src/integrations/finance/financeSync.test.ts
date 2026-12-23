import { afterAll, beforeAll, describe, expect, it, vi } from 'bun:test';
import type { Account, Holding } from '../../../../shared/finance/finance.js';
import { emptyMarket, type MarketData, type OptionSide, type WatchEntry } from '../../../../shared/finance/market.js';
import type { RegionId, RegionState } from '../../../../shared/finance/world.js';
import { setSystemTime, waitFor } from '../../../../testing.js';

let accounts: Account[] = [];
let holdings: Holding[] = [];
let market: MarketData = emptyMarket();
const order: string[] = [];
let ibFails = false;
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  '../../agent/claude/sync/ibSync.js': { ...(await import('../../agent/claude/sync/ibSync.js')) },
  '../../agent/claude/sync/marketSync.js': { ...(await import('../../agent/claude/sync/marketSync.js')) },
  './finance.js': { ...(await import('./finance.js')) },
  './personal.js': { ...(await import('./personal.js')) },
  './market.js': { ...(await import('./market.js')) },
  './world.js': { ...(await import('./world.js')) },
  '../../agent/claude/sync/worldSync.js': { ...(await import('../../agent/claude/sync/worldSync.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
});
vi.mock('../../agent/claude/sync/ibSync.js', () => ({
  syncIb: async () => {
    order.push('ib');
    if (ibFails) throw new Error('down');
  },
}));
vi.mock('../../agent/claude/sync/marketSync.js', () => ({
  syncMarket: async () => {
    order.push('market');
  },
  syncQuotes: async () => undefined,
  backfill: async () => undefined,
  searchSymbols: async () => [],
  refreshOptions: async () => null,
}));
vi.mock('./finance.js', () => ({
  financeData: async () => ({ accounts, holdings }),
  financeRemote: () => '',
  readMini: async () => null,
  postMini: async () => null,
}));
vi.mock('./personal.js', () => ({
  snapshotNetWorth: async () => {
    order.push('snapshot');
  },
}));
vi.mock('./market.js', () => ({
  marketData: async () => market,
  addUserSymbol: async () => ({ added: [] }),
  readHistory: async () => [],
}));
let regions: Partial<Record<RegionId, RegionState>> = {};
const world: string[] = [];
vi.mock('./world.js', () => ({
  worldData: async () => ({ regions }),
  addOpened: async () => undefined,
  keyForConid: async () => null,
  instrumentView: async () => null,
  worldPayload: async () => null,
}));
vi.mock('../../agent/claude/sync/worldSync.js', () => ({
  resolveUniverse: async () => {
    world.push('resolve');
  },
  syncRegion: async (r: { id: string }) => {
    world.push(r.id);
  },
  backfillTick: async () => {
    world.push('backfill');
  },
  openInstrument: async () => ({ key: '' }),
}));
const { dailyDue, dailyTick, marketDue, optionsTick, startSync, syncing, syncMarkets } = await import(
  './financeSync.js'
);

const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).getTime();
const account = (source: string, updatedAt: number, errorAt?: number): Account => ({
  id: 'U1',
  name: 'U1',
  baseCurrency: 'NOK',
  updatedAt,
  source,
  ...(errorAt ? { lastError: { message: 'x', at: errorAt } } : {}),
});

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

describe('startSync', () => {
  it('runs at most once per 10 minutes and says when one is running', async () => {
    let finish: () => void = () => undefined;
    const sync = () =>
      new Promise<void>((r) => {
        finish = r;
      });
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

const synced = (lastRun: number, errorAt?: number): MarketData => ({
  ...emptyMarket(),
  sync: { lastRun, ...(errorAt ? { lastError: { message: 'x', at: errorAt } } : {}) },
});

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

  it('runs when only one market traded and skips days both were closed', () => {
    expect(marketDue(synced(0), at(26, 22, 30))).toBe(true);
    expect(marketDue(synced(0), new Date(2026, 11, 25, 22, 30).getTime())).toBe(false);
    expect(marketDue(synced(0), at(20, 22, 30))).toBe(true);
  });
});

describe('syncAll', () => {
  it('writes the net worth snapshot after a finished daily IB sync only', async () => {
    order.length = 0;
    accounts = [];
    expect(await dailyTick(undefined, at(20, 7, 30))).toBe(true);
    await waitFor(() => expect(syncing()).toBe(false));
    ibFails = true;
    expect(await dailyTick(undefined, at(21, 7, 30))).toBe(true);
    await waitFor(() => expect(syncing()).toBe(false));
    ibFails = false;
    expect(order).toEqual(['ib', 'snapshot', 'ib']);
  });
});

const entry = (symbol: string, conid: number, currency: string, secType = 'STK'): WatchEntry => ({
  symbol,
  name: symbol,
  conid,
  exchange: currency === 'EUR' ? 'IBIS' : 'NASDAQ',
  secType,
  currency,
  added: '2026-11-01',
  source: 'holding',
});
const held = (symbol: string, conid?: number): Holding => ({
  accountId: 'U1',
  symbol,
  name: symbol,
  currency: 'USD',
  quantity: 1,
  costLocal: 1,
  valueLocal: 1,
  valueNok: 1,
  day: '2026-11-01',
  ...(conid ? { conid } : {}),
});
const side = (iv: number | null): OptionSide => ({
  bid: null,
  ask: null,
  iv,
  delta: null,
  theta: null,
  breakEven: null,
});

describe('options tick', () => {
  // The mini runs on Oslo time. 2026-11-02 is a Monday; 21:00 Oslo is 15:00 in New York, 16:00 Oslo is 16:00 in Frankfurt.
  beforeAll(() => {
    process.env.TZ = 'Europe/Oslo';
  });
  afterAll(() => {
    process.env.TZ = 'UTC';
  });
  const tick = async (h: number, m = 0, day = 2) => {
    setSystemTime(at(day, h, m));
    const asked: string[] = [];
    await optionsTick(async (s) => {
      asked.push(s);
    });
    setSystemTime();
    return asked;
  };

  it('refreshes a held US stock once from 21:00 while New York is open', async () => {
    market = {
      ...emptyMarket(),
      watchlist: [entry('NVDA', 1, 'USD'), entry('MU', 2, 'USD'), entry('SPY', 3, 'USD', 'ETF')],
    };
    holdings = [held('NVIDIA CORP', 1), held('SPY')];
    expect(await tick(20, 55)).toEqual([]);
    expect(await tick(21, 0)).toEqual(['NVDA']);
    expect(await tick(21, 5)).toEqual([]);
    expect(await tick(22, 5, 3)).toEqual([]);
  });

  it('skips weekends and a day whose snapshot already has an IV', async () => {
    market = { ...emptyMarket(), watchlist: [entry('GOOGL', 5, 'USD')] };
    holdings = [held('GOOGL', 5)];
    expect(await tick(21, 0, 7)).toEqual([]);
    expect(await tick(21, 0, 8)).toEqual([]);
    const googl = {
      symbol: 'GOOGL',
      expiry: '2026-12-18',
      strike: 300,
      call: side(0.31),
      put: side(null),
      at: at(9, 15, 40),
    };
    market.options = { GOOGL: googl };
    expect(await tick(21, 0, 9)).toEqual([]);
    googl.at = at(6, 21);
    expect(await tick(21, 0, 9)).toEqual(['GOOGL']);
  });

  it('skips exchange holidays: Thanksgiving closes New York only, Christmas both', async () => {
    market = { ...emptyMarket(), watchlist: [entry('GOOGL', 5, 'USD'), entry('NVD', 4, 'EUR')] };
    holdings = [held('GOOGL', 5), held('NVD', 4)];
    expect(await tick(16, 0, 26)).toEqual(['NVD']);
    expect(await tick(21, 0, 26)).toEqual([]);
    setSystemTime(new Date(2026, 11, 25, 16).getTime());
    const asked: string[] = [];
    await optionsTick(async (s) => {
      asked.push(s);
    });
    setSystemTime(new Date(2026, 11, 25, 21).getTime());
    await optionsTick(async (s) => {
      asked.push(s);
    });
    setSystemTime();
    expect(asked).toEqual([]);
  });

  it('retries a refresh without IV every 30 minutes, at most 3 times a day, until the close', async () => {
    market = { ...emptyMarket(), watchlist: [entry('MU', 2, 'USD'), entry('ECO', 6, 'EUR')] };
    holdings = [held('MU', 2), held('ECO', 6)];
    setSystemTime(at(10, 21));
    expect(
      await optionsTick(async () => {
        throw new Error('not connected');
      }),
    ).toEqual(['MU']);
    setSystemTime();
    expect(await tick(21, 10, 10)).toEqual([]);
    expect(await tick(21, 30, 10)).toEqual(['MU']);
    expect(await tick(22, 0, 10)).toEqual([]);
    expect(await tick(21, 0, 11)).toEqual(['MU']);
    market.options = {
      MU: { symbol: 'MU', expiry: '2026-12-18', strike: 100, call: side(null), put: side(0.4), at: at(11, 21, 1) },
    };
    expect(await tick(21, 30, 11)).toEqual([]);
    expect(await tick(16, 0, 12)).toEqual(['ECO']);
    expect(await tick(16, 30, 12)).toEqual(['ECO']);
    expect(await tick(17, 0, 12)).toEqual(['ECO']);
    expect(await tick(17, 29, 12)).toEqual([]);
  });
});

describe('Sync now on Markets', () => {
  it('runs every region closed today, synced or not, behind the 10-minute guard', async () => {
    regions = { asia: { synced: '2026-12-01' }, europe: { synced: '2026-12-01' } };
    world.length = 0;
    expect(syncMarkets(Date.UTC(2026, 11, 1, 17, 5))).toEqual({ syncing: true, message: 'Syncing' });
    await waitFor(() => expect(syncing()).toBe(false));
    expect(world).toEqual(['resolve', 'asia', 'europe']);
    expect(syncMarkets(Date.UTC(2026, 11, 1, 17, 10)).message).toBe('Synced less than 10 minutes ago');
  });
});
