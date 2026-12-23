import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';
import type { ParsedCalls } from '../../../../shared/finance/market.js';
import type { Holding } from '../../../../shared/finance/finance.js';

let home: string;
let market: typeof import('./market.js');
const dir = () => path.join(home, '.mekk', 'finance');
const NOW = new Date(2026, 10, 28, 12).getTime();
const data = async (now?: number) => {
  const d = await market.marketData(now);
  if (!d) throw new Error('no market data');
  return d;
};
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
  it('adds holdings as non-removable and frees one that is sold', async () => {
    await market.syncHoldings([holding('NVDA', 4815747), holding('TSLA')], NOW);
    let d = await data();
    expect(d.watchlist.find((e) => e.symbol === 'NVDA')).toMatchObject({ source: 'holding', conid: 4815747 });
    expect(d.watchlist.find((e) => e.symbol === 'TSLA')).toMatchObject({
      source: 'holding',
      conid: null,
      name: 'TSLA Inc',
    });
    await expect(market.removeFromWatchlist('TSLA')).rejects.toThrow(market.HELD);
    await market.syncHoldings([holding('NVDA')], NOW);
    d = await data();
    expect(d.watchlist.find((e) => e.symbol === 'TSLA')?.source).toBe('user');
    expect(d.watchlist.find((e) => e.symbol === 'NVDA')).toMatchObject({ source: 'holding', conid: 4815747 });
    await market.removeFromWatchlist('TSLA');
    expect((await data()).watchlist.some((e) => e.symbol === 'TSLA')).toBe(false);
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
    expect((await data()).quotes.GOOGL).toMatchObject({ last: 310, divYield: 0.32 });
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
    let d = await data();
    expect(d.sync).toEqual({ lastRun: NOW, lastError: { message: 'IB sync timed out', at: NOW + 5 } });
    expect(d.quotes.MU.last).toBe(100);
    await market.saveParsed(parsed({}), NOW + 10);
    d = await data();
    expect(d.sync).toEqual({ lastRun: NOW + 10 });
  });
});
