import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import type { Ctx } from './routeTypes.js';

let home: string;
let mini: ReturnType<typeof Bun.serve>;
const seen: { method: string; path: string; type: string | null; body: string }[] = [];
let financeRoutes: typeof import('./financeRoutes.js').financeRoutes;
let financeRemote: typeof import('../integrations/finance.js').financeRemote;

async function call(base: string, method: string, p: string, body?: string) {
  const url = new URL(p, 'http://x');
  const req = new Request(url, { method, body, headers: body ? { 'content-type': 'text/csv' } : undefined });
  const out = (await financeRoutes(base)[`${method} ${url.pathname}`].run({
    req,
    url,
    method,
    ip: '127.0.0.1',
    body: null,
  } as Ctx)) as { status: number; text: string };
  return { status: out.status, json: JSON.parse(out.text) };
}

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-forward-'));
  stubEnv('HOME', home);
  mini = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      seen.push({
        method: req.method,
        path: url.pathname + url.search,
        type: req.headers.get('content-type'),
        body: await req.text(),
      });
      return Response.json({ accounts: [], from: 'mini' });
    },
  });
  ({ financeRoutes } = await import('./financeRoutes.js'));
  ({ financeRemote } = await import('../integrations/finance.js'));
});

afterAll(() => {
  mini.stop(true);
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('finance forward', () => {
  it('keeps the data here when the hub is local, else goes to the mini', () => {
    expect(financeRemote('http://localhost:7790', '')).toBe('');
    expect(financeRemote('http://127.0.0.1:7790', 'http://other:8000')).toBe('');
    expect(financeRemote('http://mini.netbird.cloud:7790', '')).toBe('http://mini.netbird.cloud:7777');
    expect(financeRemote('http://100.1.2.3:7790', 'http://other:8000/')).toBe('http://other:8000');
  });

  it('passes reads and uploads to the mini and stores nothing here', async () => {
    const base = `http://127.0.0.1:${mini.port}`;
    expect(await call(base, 'GET', '/api/finance')).toEqual({ status: 200, json: { accounts: [], from: 'mini' } });
    expect((await call(base, 'POST', '/api/finance/upload?name=U1.csv', 'Statement,Header\n')).status).toBe(200);
    expect(seen).toEqual([
      { method: 'GET', path: '/api/finance', type: null, body: '' },
      { method: 'POST', path: '/api/finance/upload?name=U1.csv', type: 'text/csv', body: 'Statement,Header\n' },
    ]);
    expect(fs.existsSync(path.join(home, '.agentview', 'finance'))).toBe(false);
  });

  it('passes the market routes to the mini', async () => {
    const base = `http://127.0.0.1:${mini.port}`;
    seen.length = 0;
    expect((await call(base, 'GET', '/api/finance/market')).json.from).toBe('mini');
    expect((await call(base, 'GET', '/api/finance/world')).json.from).toBe('mini');
    expect((await call(base, 'DELETE', '/api/finance/watchlist?symbol=TSM')).status).toBe(200);
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual([
      'GET /api/finance/market',
      'GET /api/finance/world',
      'DELETE /api/finance/watchlist?symbol=TSM',
    ]);
    expect(fs.existsSync(path.join(home, '.agentview', 'finance'))).toBe(false);
  });

  it('passes the personal routes to the mini', async () => {
    const base = `http://127.0.0.1:${mini.port}`;
    seen.length = 0;
    expect((await call(base, 'GET', '/api/finance/personal')).json.from).toBe('mini');
    expect((await call(base, 'POST', '/api/finance/personal', '{"kind":"cash","name":"Savings","add":1}')).status).toBe(
      200,
    );
    expect((await call(base, 'POST', '/api/finance/personal/import', '{"path":"/tmp/x"}')).status).toBe(200);
    expect(seen.map((s) => `${s.method} ${s.path} ${s.body}`)).toEqual([
      'GET /api/finance/personal ',
      'POST /api/finance/personal {"kind":"cash","name":"Savings","add":1}',
      'POST /api/finance/personal/import {"path":"/tmp/x"}',
    ]);
    expect(fs.existsSync(path.join(home, '.agentview', 'finance'))).toBe(false);
  });

  it('answers with the error when the mini cannot be reached', async () => {
    const r = await call('http://127.0.0.1:1', 'POST', '/api/finance/sync');
    expect(r.status).toBe(502);
    expect(r.json.error).toStartWith('Mini not reachable: ');
  });
});
