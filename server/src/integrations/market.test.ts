import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import { WATCH_SEED, type ParsedCalls, type WatchEntry } from '../../../shared/finance/market.js';
import type { Holding } from '../../../shared/finance/finance.js';

let home: string;
let market: typeof import('./market.js');
const dir = () => path.join(home, '.agentview', 'finance');
const NOW = new Date(2026, 10, 28, 12).getTime();
const holding = (symbol: string, conid?: number): Holding => ({
  accountId: 'U1',
  symbol,
  name: `${symbol} Inc`,
  currency: 'USD',
  quantity: 1,
  costLocal: 1,
  valueLocal: 1,
  valueNok: 10,
  day: '2026-11-28',
  conid,
});
const user = (symbol: string, conid: number | null = 1): WatchEntry => ({
  symbol,
  name: symbol,
  conid,
  exchange: 'NASDAQ',
  secType: 'STK',
  currency: 'USD',
  added: '2026-11-28',
  source: 'user',
});
const parsed = (p: Partial<ParsedCalls>): ParsedCalls => ({
  quotes: {},
  gauges: {},
  bars: {},
  earnings: {},
  options: {},
  ...p,
});

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'market-'));
  stubEnv('HOME', home);
  market = await import('./market.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => fs.rmSync(dir(), { recursive: true, force: true }));

describe('market store', () => {
  it('seeds the watchlist once and keeps a later empty list', async () => {
    const d = await market.marketData(NOW);
    expect(d.watchlist.map((e) => e.symbol)).toEqual([...WATCH_SEED]);
    expect(d.watchlist[0]).toMatchObject({ conid: null, added: '2026-11-28', source: 'user' });
    expect(fs.existsSync(path.join(dir(), 'market.json'))).toBe(true);
    for (const s of WATCH_SEED) await market.removeFromWatchlist(s, NOW);
    expect((await market.marketData(NOW)).watchlist).toEqual([]);
  });

  it('adds holdings as non-removable and frees one that is sold', async () => {
    await market.syncHoldings([holding('NVDA', 4815747), holding('TSLA')], NOW);
    let d = await market.marketData();
    expect(d.watchlist.find((e) => e.symbol === 'NVDA')).toMatchObject({ source: 'holding', conid: 4815747 });
    expect(d.watchlist.find((e) => e.symbol === 'TSLA')).toMatchObject({
      source: 'holding',
      conid: null,
      name: 'TSLA Inc',
    });
    await expect(market.removeFromWatchlist('TSLA')).rejects.toThrow(market.HELD);
    await market.syncHoldings([holding('NVDA')], NOW);
    d = await market.marketData();
    expect(d.watchlist.find((e) => e.symbol === 'TSLA')?.source).toBe('user');
    expect(d.watchlist.find((e) => e.symbol === 'NVDA')).toMatchObject({ source: 'holding', conid: 4815747 });
    await market.removeFromWatchlist('TSLA');
    expect((await market.marketData()).watchlist.some((e) => e.symbol === 'TSLA')).toBe(false);
  });

  it('adds a symbol once and fills a missing contract id', async () => {
    expect(await market.addToWatchlist([user('AAPL')], NOW)).toEqual({ added: ['AAPL'] });
    expect(await market.addToWatchlist([{ ...user('AAPL', 2), name: 'Other' }], NOW)).toEqual({ added: [] });
    await market.addToWatchlist([user('GOOGL', 208813719)], NOW);
    const d = await market.marketData();
    expect(d.watchlist.filter((e) => e.symbol === 'AAPL')).toEqual([user('AAPL')]);
    expect(d.watchlist.find((e) => e.symbol === 'GOOGL')).toMatchObject({ conid: 208813719, added: '2026-11-28' });
    await expect(market.removeFromWatchlist('NOPE')).rejects.toThrow('NOPE is not on the watchlist');
  });

  it("keeps a holding's looked-up name and exchange when the holdings are seeded again", async () => {
    await market.syncHoldings([holding('NVD', 13104788)], NOW);
    expect((await market.marketData()).watchlist.find((e) => e.symbol === 'NVD')).toMatchObject({
      name: 'NVD Inc',
      exchange: '',
    });
    await market.addToWatchlist(
      [{ ...user('NVD', 13104788), name: 'NVIDIA CORP', exchange: 'IBIS', source: 'holding' }],
      NOW,
    );
    await market.syncHoldings([holding('NVD', 13104788)], NOW);
    expect((await market.marketData()).watchlist.find((e) => e.symbol === 'NVD')).toMatchObject({
      name: 'NVIDIA CORP',
      exchange: 'IBIS',
      conid: 13104788,
      source: 'holding',
    });
  });

  it('stores parsed numbers and closes, and removing a symbol drops them', async () => {
    const quote = {
      symbol: 'MU',
      last: 100,
      at: NOW,
      dayAbs: 1,
      dayPct: 1,
      ytdPct: 5,
      high52: 120,
      low52: 60,
      divYield: null,
      hv: 40,
      iv: 45,
    };
    await market.saveParsed(
      parsed({
        quotes: { MU: quote },
        bars: {
          MU: [
            { day: '2026-11-26', close: 98 },
            { day: '2026-11-27', close: 99 },
          ],
        },
      }),
      NOW,
    );
    await market.saveParsed(
      parsed({
        bars: {
          MU: [
            { day: '2026-11-27', close: 99.5 },
            { day: '2026-11-28', close: 100 },
          ],
        },
      }),
      NOW + 1,
    );
    expect(await market.readHistory('MU')).toEqual([
      { day: '2026-11-26', close: 98 },
      { day: '2026-11-27', close: 99.5 },
      { day: '2026-11-28', close: 100 },
    ]);
    let d = await market.marketData();
    expect(d.quotes.MU).toEqual(quote);
    expect(d.sync).toEqual({ lastRun: NOW + 1 });
    await market.removeFromWatchlist('MU');
    d = await market.marketData();
    expect(d.quotes.MU).toBeUndefined();
    expect(await market.readHistory('MU')).toEqual([]);
    expect(fs.existsSync(path.join(dir(), 'history', 'MU.json'))).toBe(false);
  });

  it('keeps the last dividend yield when a later snapshot leaves it empty', async () => {
    const quote = {
      symbol: 'GOOGL',
      last: 300,
      at: NOW,
      dayAbs: null,
      dayPct: null,
      ytdPct: null,
      high52: null,
      low52: null,
      divYield: 0.32,
      hv: null,
      iv: null,
    };
    await market.saveParsed(parsed({ quotes: { GOOGL: quote } }), NOW);
    await market.saveParsed(parsed({ quotes: { GOOGL: { ...quote, last: 310, divYield: null } } }), NOW + 1);
    expect((await market.marketData()).quotes.GOOGL).toMatchObject({ last: 310, divYield: 0.32 });
  });

  it('keeps history file names inside the history folder', async () => {
    await market.saveBars('../BRK B', [{ day: '2026-11-28', close: 1 }]);
    expect(fs.readdirSync(path.join(dir(), 'history'))).toEqual(['_._BRK_B.json']);
  });

  it('records a failed query and keeps the data until the next good one', async () => {
    const quote = {
      symbol: 'MU',
      last: 100,
      at: NOW,
      dayAbs: null,
      dayPct: null,
      ytdPct: null,
      high52: null,
      low52: null,
      divYield: null,
      hv: null,
      iv: null,
    };
    await market.saveParsed(parsed({ quotes: { MU: quote } }), NOW);
    await market.recordMarketError('IB sync timed out', NOW + 5);
    let d = await market.marketData();
    expect(d.sync).toEqual({ lastRun: NOW, lastError: { message: 'IB sync timed out', at: NOW + 5 } });
    expect(d.quotes.MU.last).toBe(100);
    await market.saveParsed(parsed({}), NOW + 10);
    d = await market.marketData();
    expect(d.sync).toEqual({ lastRun: NOW + 10 });
  });
});
