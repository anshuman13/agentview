import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { setSystemTime, stubEnv, unstubAllEnvs, waitFor } from '../../../testing.js';
import type { RouteDeps } from './routes.js';

const fx = JSON.parse(fs.readFileSync(new URL('../../../shared/fixtures/finance.json', import.meta.url), 'utf8'));
const c = fx.parseActivityStatement.find(
  (x: { name: string }) => x.name === 'trades, positions, dividends, tax, fees, deposits',
);
const FULL = c.lines.join(c.crlf ? '\r\n' : '\n');

let release: () => void = () => undefined;
const syncIb = vi.fn(() => new Promise<void>((r) => (release = r)));
// HOME is set before the real modules below load, since they read it when they load.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-routes-'));
stubEnv('HOME', home);
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  '../agent/claude/sync/ibSync.js': { ...(await import('../agent/claude/sync/ibSync.js')) },
  '../agent/claude/sync/marketSync.js': { ...(await import('../agent/claude/sync/marketSync.js')) },
  '../agent/claude/sync/worldSync.js': { ...(await import('../agent/claude/sync/worldSync.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
});
vi.mock('../agent/claude/sync/ibSync.js', () => ({ syncIb }));
const syncMarket = vi.fn(async () => undefined);
const backfill = vi.fn(async (_s: string) => undefined);
const searchSymbols = vi.fn(async (q: string) =>
  q ? [{ symbol: 'TSM', conid: 6223250, exchange: 'NYSE', secType: 'STK', name: 'TAIWAN SEMI' }] : [],
);
const refreshOptions = vi.fn(async (_s: string) => null);
vi.mock('../agent/claude/sync/marketSync.js', () => ({
  syncMarket,
  backfill,
  searchSymbols,
  refreshOptions,
  syncQuotes: async () => undefined,
}));
let opened: () => void = () => undefined;
const openInstrument = vi.fn(async (c: { symbol: string; exchange: string }) => {
  await new Promise<void>((r) => (opened = r));
  const { saveBackfill } = await import('../integrations/world.js');
  await saveBackfill(`${c.symbol}.${c.exchange}`, [
    { day: '2026-11-26', close: 300 },
    { day: '2026-11-27', close: 301 },
  ]);
});
const resolveUniverse = vi.fn(async () => undefined);
vi.mock('../agent/claude/sync/worldSync.js', () => ({
  openInstrument,
  resolveUniverse,
  syncRegion: async () => undefined,
  backfillTick: async () => undefined,
}));

let dispatch: (req: Request, url: URL, ip: string) => Promise<Response>;
const dir = () => path.join(home, '.agentview', 'finance');

async function call(method: string, p: string, body?: string) {
  const url = new URL(p, 'http://x');
  const res = await dispatch(new Request(url, { method, body }), url, '127.0.0.1');
  return { code: res.status, json: await res.json() };
}

beforeAll(async () => {
  const { createRoutes } = await import('./routes.js');
  ({ dispatch } = createRoutes({
    chats: () => new Map(),
    lastViewed: () => '',
    serveWeb: async () => null,
  } as unknown as RouteDeps));
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => fs.rmSync(dir(), { recursive: true, force: true }));

describe('finance routes', () => {
  it('uploads a statement once and refuses anything else', async () => {
    expect((await call('POST', '/api/finance/upload?name=U1234567.csv', FULL)).json.message).toBe(
      'Added 9 transactions, 1 holding (0 already there)',
    );
    expect((await call('POST', '/api/finance/upload?name=U1234567.csv', FULL)).json.message).toBe(
      'Added 0 transactions, 1 holding (9 already there)',
    );
    expect(await call('POST', '/api/finance/upload?name=bank.csv', 'date,amount\n2025-01-01,5')).toEqual({
      code: 400,
      json: { error: 'Not an IB activity statement' },
    });
    const d = (await call('GET', '/api/finance')).json;
    expect([d.accounts.length, d.txns.length, d.syncing]).toEqual([1, 9, false]);
  });

  it('imports statement text and adds rows, refusing a bad row', async () => {
    expect(
      (await call('POST', '/api/finance/import', JSON.stringify({ text: FULL, name: 'a.csv' }))).json.message,
    ).toBe('Added 9 transactions, 1 holding (0 already there)');
    const row = { account: 'U1', date: '2025-03-01', type: 'dividend', symbol: 'AAPL', amount: 5, currency: 'NOK' };
    const rows = JSON.stringify({ kind: 'transactions', rows: [row] });
    expect((await call('POST', '/api/finance/rows', rows)).json.message).toBe(
      'Added 1 transaction, 0 holdings (0 already there)',
    );
    expect((await call('POST', '/api/finance/rows', rows)).json.message).toBe(
      'Added 0 transactions, 0 holdings (1 already there)',
    );
    const bad = await call(
      'POST',
      '/api/finance/rows',
      JSON.stringify({ kind: 'transactions', rows: [{ ...row, currency: undefined }] }),
    );
    expect(bad.code).toBe(400);
    expect(bad.json.error).toContain('currency');
  });

  it('runs one sync at a time', async () => {
    expect((await call('POST', '/api/finance/sync')).json).toEqual({ syncing: true, message: 'Syncing' });
    expect((await call('POST', '/api/finance/sync')).json).toEqual({ syncing: true, message: 'Already syncing' });
    expect((await call('GET', '/api/finance')).json.syncing).toBe(true);
    expect(syncIb).toHaveBeenCalledTimes(1);
    release();
    await waitFor(async () => expect((await call('GET', '/api/finance')).json.syncing).toBe(false));
    expect(syncMarket).toHaveBeenCalledTimes(1);
  });

  it('serves the market and stock data, adds and removes symbols', async () => {
    const m = (await call('GET', '/api/finance/market')).json;
    expect(m.watchlist.map((e: { symbol: string }) => e.symbol)).toContain('NVDA');
    expect(m.closes.NVDA).toEqual([]);
    expect(m.syncing).toBe(false);
    const hist = path.join(dir(), 'history');
    fs.mkdirSync(hist, { recursive: true });
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    fs.writeFileSync(
      path.join(hist, 'NVDA.json'),
      JSON.stringify([
        { day: day(400), close: 1 },
        { day: day(3), close: 2 },
      ]),
    );
    expect((await call('GET', '/api/finance/market')).json.closes.NVDA).toEqual([{ day: day(3), close: 2 }]);
    const s = await call('GET', '/api/finance/stock?symbol=nvda');
    expect([s.json.entry.symbol, s.json.bars.length, s.json.quote, s.json.options]).toEqual(['NVDA', 2, null, null]);
    expect(s.json.watched).toBe(true);
    expect(await call('GET', '/api/finance/stock?symbol=XYZ')).toEqual({
      code: 404,
      json: { error: 'XYZ is not on the watchlist or Markets' },
    });
    expect(await call('GET', '/api/finance/stock')).toEqual({ code: 400, json: { error: 'symbol is required' } });

    expect((await call('GET', '/api/finance/search?q=tsm')).json).toEqual([
      { symbol: 'TSM', conid: 6223250, exchange: 'NYSE', secType: 'STK', name: 'TAIWAN SEMI' },
    ]);
    const add = JSON.stringify({
      symbol: 'TSM',
      conid: 6223250,
      exchange: 'NYSE',
      secType: 'STK',
      name: 'TAIWAN SEMI',
    });
    expect((await call('POST', '/api/finance/watchlist', add)).json).toEqual({ added: ['TSM'] });
    expect((await call('POST', '/api/finance/watchlist', add)).json).toEqual({ added: [] });
    expect(backfill.mock.calls).toEqual([['TSM']]);
    expect((await call('GET', '/api/finance/stock?symbol=TSM')).json.entry).toMatchObject({
      conid: 6223250,
      exchange: 'NYSE',
      source: 'user',
    });
    expect((await call('POST', '/api/finance/options?symbol=TSM')).json).toEqual({ options: null });
    expect(refreshOptions.mock.calls).toEqual([['TSM']]);

    expect((await call('DELETE', '/api/finance/watchlist?symbol=TSM')).json).toEqual({ removed: 'TSM' });
    expect((await call('DELETE', '/api/finance/watchlist?symbol=TSM')).code).toBe(404);
    expect((await call('POST', '/api/finance/watchlist', '{}')).json).toEqual({ error: 'symbol is required' });
  });

  it('refuses to remove a holding', async () => {
    const m = (await call('GET', '/api/finance/market')).json;
    m.watchlist[0].source = 'holding';
    fs.writeFileSync(path.join(dir(), 'market.json'), JSON.stringify(m));
    expect(await call('DELETE', `/api/finance/watchlist?symbol=${m.watchlist[0].symbol}`)).toEqual({
      code: 400,
      json: { error: 'Held in your portfolio' },
    });
  });

  it('serves Markets and a tracked instrument, and syncs Markets on request', async () => {
    const w = (await call('GET', '/api/finance/world')).json;
    expect(w.regions.map((r: { name: string }) => r.name)).toEqual(['US', 'Europe', 'Nordics', 'Asia', 'Other']);
    expect(w.syncing).toBe(false);
    const spx = (await call('GET', '/api/finance/instrument?key=spx.cboe')).json;
    expect([spx.key, spx.row.kind, spx.status, spx.bars, spx.historyFrom, spx.stock, spx.loading]).toEqual([
      'SPX.CBOE',
      'index',
      'ok',
      [],
      null,
      null,
      false,
    ]);
    expect((await call('GET', '/api/finance/instrument?key=AAPL')).json.stock).toMatchObject({
      entry: { symbol: 'AAPL', conid: 265598 },
      watched: false,
    });
    expect(await call('GET', '/api/finance/instrument?key=NOPE')).toEqual({
      code: 404,
      json: { error: 'NOPE is not on Markets or opened' },
    });
    expect(await call('GET', '/api/finance/instrument')).toEqual({ code: 400, json: { error: 'key is required' } });

    setSystemTime(Date.now() + 11 * 60_000);
    try {
      expect((await call('POST', '/api/finance/sync?view=markets')).json).toEqual({
        syncing: true,
        message: 'Syncing',
      });
      await waitFor(async () => expect((await call('GET', '/api/finance/world')).json.syncing).toBe(false));
      expect(resolveUniverse).toHaveBeenCalledTimes(1);
      expect(syncIb).toHaveBeenCalledTimes(1);
    } finally {
      setSystemTime();
    }
  });

  it('opens a search hit, shows it loading, then serves its history', async () => {
    const hit = JSON.stringify({
      symbol: 'rog',
      conid: 262798,
      exchange: 'EBS',
      secType: 'STK',
      name: 'ROCHE HOLDING',
      currency: 'CHF',
    });
    expect((await call('POST', '/api/finance/open', hit)).json).toEqual({ key: 'ROG.EBS' });
    expect((await call('POST', '/api/finance/open', hit)).json).toEqual({ key: 'ROG.EBS' });
    expect<unknown>(openInstrument.mock.calls).toEqual([
      [{ symbol: 'ROG', conid: 262798, exchange: 'EBS', secType: 'STK', currency: 'CHF' }],
    ]);
    const before = (await call('GET', '/api/finance/instrument?key=ROG.EBS')).json;
    expect([before.status, before.loading, before.bars, before.stock.watched, before.stock.entry.name]).toEqual([
      'pending',
      true,
      [],
      false,
      'ROCHE HOLDING',
    ]);
    expect((await call('GET', '/api/finance/opened')).json).toMatchObject([
      { key: 'ROG.EBS', conid: 262798, quote: 'SMART', currency: 'CHF' },
    ]);

    opened();
    await waitFor(async () =>
      expect((await call('GET', '/api/finance/instrument?key=ROG.EBS')).json.loading).toBe(false),
    );
    const after = (await call('GET', '/api/finance/instrument?key=ROG.EBS')).json;
    expect([after.status, after.bars.length, after.historyFrom]).toEqual(['ok', 2, '2026-11-26']);
    expect((await call('GET', '/api/finance/stock?symbol=rog.ebs')).json).toMatchObject({
      entry: { symbol: 'ROG.EBS', currency: 'CHF', exchange: 'EBS' },
      quote: null,
      watched: false,
    });
    const watch = JSON.stringify({
      symbol: 'ROG.EBS',
      conid: 262798,
      exchange: 'EBS',
      secType: 'STK',
      name: 'ROCHE HOLDING',
      currency: 'CHF',
    });
    expect((await call('POST', '/api/finance/watchlist', watch)).json).toEqual({ added: ['ROG.EBS'] });
    expect(backfill.mock.calls).not.toContainEqual(['ROG.EBS']);
    expect((await call('GET', '/api/finance/stock?symbol=ROG.EBS')).json).toMatchObject({
      bars: [{}, {}],
      watched: true,
    });

    const us = JSON.stringify({ symbol: 'TSM', conid: 6223250, exchange: 'NYSE', secType: 'STK', name: 'TAIWAN SEMI' });
    expect((await call('POST', '/api/finance/open', us)).json).toEqual({ key: 'TSM' });
    opened();
    expect((await call('POST', '/api/finance/open', '{"symbol":"X"}')).json).toEqual({
      error: 'symbol and conid are required',
    });
  });

  it('serves, changes and imports the personal data, refusing bad values', async () => {
    expect((await call('GET', '/api/finance/personal')).json).toMatchObject({
      data: { payslips: [], cash: [], snapshots: [] },
      investments: null,
    });
    const post = (change: object) => call('POST', '/api/finance/personal', JSON.stringify(change));
    expect(
      (await post({ kind: 'cash', name: 'Savings', bank: 'Example Bank', balance: 100000 })).json.netWorth,
    ).toMatchObject({ cash: 100000, total: 100000 });
    expect((await post({ kind: 'cash', name: 'savings', add: 50000 })).json.data.cash).toMatchObject([
      { name: 'Savings', balance: 150000 },
    ]);
    expect(
      (await post({ kind: 'mortgage', propertyValue: 4000000, balance: 3000000, ratePct: 5, termYears: 25 })).json
        .netWorth.equity,
    ).toBe(1000000);
    expect(
      (await post({ kind: 'budget', income: 40000, lines: [{ name: 'Food', amount: 9000 }] })).json.data.budget.lines,
    ).toMatchObject([{ id: 'b1', name: 'Food' }]);
    expect((await post({ kind: 'pension', ratePct: 7, balance: 200000 })).json.netWorth).toMatchObject({
      pension: 200000,
      total: 1350000,
    });
    expect((await post({ kind: 'payslip', month: '2026-10', net: 36000 })).json.data.payslips).toMatchObject([
      { month: '2026-10', net: 36000, edited: true },
    ]);
    expect(await post({ kind: 'cash', name: 'Holiday', add: 1000 })).toEqual({
      code: 400,
      json: { error: 'No cash account named Holiday. Accounts: Savings' },
    });
    expect(await post({ kind: 'mortgage', ratePct: 600 })).toEqual({
      code: 400,
      json: { error: 'ratePct must be between 0 and 100' },
    });
    const folder = fileURLToPath(new URL('../../../shared/fixtures/payslips', import.meta.url));
    expect((await call('POST', '/api/finance/personal/import', JSON.stringify({ path: folder }))).json).toMatchObject({
      added: 4,
      annual: 2,
      refused: [],
    });
    expect((await call('GET', '/api/finance/personal')).json.data.snapshots).toHaveLength(1);
  });
});
