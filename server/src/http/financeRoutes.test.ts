import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { stubEnv, unstubAllEnvs, waitFor } from '../../../testing.js';
import type { RouteDeps } from './routes.js';

const fx = JSON.parse(fs.readFileSync(new URL('../../../shared/fixtures/finance.json', import.meta.url), 'utf8'));
const c = fx.parseActivityStatement.find((x: { name: string }) => x.name === 'trades, positions, dividends, tax, fees, deposits');
const FULL = c.lines.join(c.crlf ? '\r\n' : '\n');

let release = () => {};
const syncIb = vi.fn(() => new Promise<void>((r) => (release = r)));
vi.mock('../agent/claude/ibSync.js', () => ({ syncIb }));
const syncMarket = vi.fn(async () => undefined);
vi.mock('../agent/claude/marketSync.js', () => ({ syncMarket }));

let home: string;
let dispatch: (req: Request, url: URL, ip: string) => Promise<Response>;
const dir = () => path.join(home, '.agentview', 'finance');

async function call(method: string, p: string, body?: string) {
  const url = new URL(p, 'http://x');
  const res = await dispatch(new Request(url, { method, body }), url, '127.0.0.1');
  return { code: res.status, json: await res.json() };
}

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-routes-'));
  stubEnv('HOME', home);
  const { createRoutes } = await import('./routes.js');
  ({ dispatch } = createRoutes({ chats: () => new Map(), lastViewed: () => '', serveWeb: async () => null } as unknown as RouteDeps));
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => fs.rmSync(dir(), { recursive: true, force: true }));

describe('finance routes', () => {
  it('uploads a statement once and refuses anything else', async () => {
    expect((await call('POST', '/api/finance/upload?name=U1234567.csv', FULL)).json.message).toBe('Added 9 transactions, 1 holding (0 already there)');
    expect((await call('POST', '/api/finance/upload?name=U1234567.csv', FULL)).json.message).toBe('Added 0 transactions, 1 holding (9 already there)');
    expect(await call('POST', '/api/finance/upload?name=bank.csv', 'date,amount\n2025-01-01,5')).toEqual({ code: 400, json: { error: 'Not an IB activity statement' } });
    const d = (await call('GET', '/api/finance')).json;
    expect([d.accounts.length, d.txns.length, d.syncing]).toEqual([1, 9, false]);
  });

  it('imports statement text and adds rows, refusing a bad row', async () => {
    expect((await call('POST', '/api/finance/import', JSON.stringify({ text: FULL, name: 'a.csv' }))).json.message).toBe('Added 9 transactions, 1 holding (0 already there)');
    const row = { account: 'U1', date: '2025-03-01', type: 'dividend', symbol: 'AAPL', amount: 5, currency: 'NOK' };
    const rows = JSON.stringify({ kind: 'transactions', rows: [row] });
    expect((await call('POST', '/api/finance/rows', rows)).json.message).toBe('Added 1 transaction, 0 holdings (0 already there)');
    expect((await call('POST', '/api/finance/rows', rows)).json.message).toBe('Added 0 transactions, 0 holdings (1 already there)');
    const bad = await call('POST', '/api/finance/rows', JSON.stringify({ kind: 'transactions', rows: [{ ...row, currency: undefined }] }));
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
});
