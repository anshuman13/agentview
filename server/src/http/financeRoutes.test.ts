import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { stubEnv, unstubAllEnvs, waitFor } from '../../../testing.js';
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
  const { saveBackfill } = await import('../integrations/finance/world.js');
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
const dir = () => path.join(home, '.mekk', 'finance');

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
      'Added 9 transactions, 1 holding (0 already there). Your total did not change: no NOK rate for USD on 2025-12-31',
    );
    expect((await call('POST', '/api/finance/upload?name=U1234567.csv', FULL)).json.message).toBe(
      'Added 0 transactions, 1 holding (9 already there). Your total did not change: no NOK rate for USD on 2025-12-31',
    );
    expect(await call('POST', '/api/finance/upload?name=bank.csv', 'date,amount\n2025-01-01,5')).toEqual({
      code: 400,
      json: { error: 'Not an IB activity statement' },
    });
    const d = (await call('GET', '/api/finance')).json;
    expect([d.accounts.length, d.txns.length, d.syncing]).toEqual([1, 9, false]);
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

  it('refuses to remove a holding', async () => {
    const m = (await call('GET', '/api/finance/market')).json;
    m.watchlist[0].source = 'holding';
    fs.writeFileSync(path.join(dir(), 'market.json'), JSON.stringify(m));
    expect(await call('DELETE', `/api/finance/watchlist?symbol=${m.watchlist[0].symbol}`)).toEqual({
      code: 400,
      json: { error: 'Held in your portfolio' },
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
