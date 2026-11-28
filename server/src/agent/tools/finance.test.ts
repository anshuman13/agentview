import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';
import type { FinanceData } from '../../../../shared/finance.js';

let home: string;
let financeTool: typeof import('./finance.js').financeTool;
let readFinance: typeof import('../../integrations/finance.js').readFinance;
let writeFinance: typeof import('../../integrations/finance.js').writeFinance;

const fx = JSON.parse(fs.readFileSync(new URL('../../../../shared/fixtures/finance.json', import.meta.url), 'utf8'));
const FULL = fx.parseActivityStatement.find((x: { name: string }) => x.name === 'trades, positions, dividends, tax, fees, deposits').lines.join('\n');

const run =(args: Record<string, unknown>) => financeTool.handler(args as never, {} as never);

const txn = (key: string, date: string, type: string, over = {}) => ({ key, accountId: 'U1', date, type, symbol: 'AAPL', name: 'Apple', quantity: 0, price: 0, amount: 10, fee: 0, currency: 'USD', amountNok: 100, source: 's.csv', ...over });
const data: FinanceData = {
  accounts: [{ id: 'U1', name: 'U1', baseCurrency: 'NOK', updatedAt: Date.now(), source: 'IB sync' }, { id: 'U2', name: 'U2', baseCurrency: 'NOK', updatedAt: Date.now(), source: 'IB sync' }],
  holdings: [
    { accountId: 'U1', symbol: 'AAPL', name: 'Apple', currency: 'USD', quantity: 10, costLocal: 1000, valueLocal: 2000, valueNok: 20000, day: '2026-11-27' },
    { accountId: 'U2', symbol: 'EQNR', name: 'Equinor', currency: 'NOK', quantity: 100, costLocal: 30000, valueLocal: 30000, valueNok: 30000, day: '2026-11-27' },
  ],
  txns: [
    txn('a', '2026-01-10', 'buy', { quantity: 10, price: 100, amount: -1000, fee: 1, amountNok: -10000 }),
    txn('b', '2026-03-01', 'dividend'),
    txn('c', '2026-06-01', 'dividend'),
    txn('d', '2026-02-01', 'deposit', { accountId: 'U2', symbol: '', name: '', amount: 5000, currency: 'NOK', amountNok: 5000 }),
  ],
  snapshots: [],
};

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-tool-'));
  stubEnv('HOME', home);
  fs.mkdirSync(path.join(home, '.agentview', 'finance'), { recursive: true });
  fs.writeFileSync(path.join(home, '.agentview', 'finance', 'finance.json'), JSON.stringify(data));
  ({ financeTool } = await import('./finance.js'));
  ({ readFinance, writeFinance } = await import('../../integrations/finance.js'));
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('finance tool', () => {
  it('returns the summary text', async () => {
    const text = await run({ action: 'summary' });
    expect(text).toStartWith('Total: 50000 NOK\nAccounts:\n- U1: 20000 NOK, 40%; Updated just now from IB sync');
    expect(text).toContain('Transactions: 4, 2026-01-10 to 2026-06-01');
  });

  it('lists holdings, optionally for one account', async () => {
    expect(await run({ action: 'holdings' })).toBe('- U2 EQNR Equinor: 100, 30000 NOK (60%), NOK, cost 30000 NOK, gain 0 NOK (0%)\n- U1 AAPL Apple: 10, 20000 NOK (40%), USD, cost 10000 NOK, gain 10000 NOK (100%)');
    expect(await run({ action: 'holdings', account: 'U1' })).toBe('- U1 AAPL Apple: 10, 20000 NOK (40%), USD, cost 10000 NOK, gain 10000 NOK (100%)');
    expect(await run({ action: 'holdings', account: 'U9' })).toBe('No account U9. Accounts: U1, U2.');
  });

  it('lists transactions newest first with filters and a limit', async () => {
    expect(await run({ action: 'transactions', account: 'U1', type: 'buy' })).toBe('1 transaction, newest first:\n- 2026-01-10 U1 buy AAPL Apple 10 @ 100: -1000 USD (-10000 NOK), fee 1 USD');
    expect(await run({ action: 'transactions', from: '2026-02-01', to: '2026-03-01' })).toBe('2 transactions, newest first:\n- 2026-03-01 U1 dividend AAPL Apple: 10 USD (100 NOK)\n- 2026-02-01 U2 deposit: 5000 NOK');
    expect(await run({ action: 'transactions', limit: 1 })).toBe('1 of 4 transactions, newest first:\n- 2026-06-01 U1 dividend AAPL Apple: 10 USD (100 NOK)');
    expect(await run({ action: 'transactions', type: 'tax' })).toBe('No transactions.');
  });

  it('reads through the mini on the laptop and reports an unreachable mini', async () => {
    const mini = Bun.serve({ port: 0, fetch: (req) => (new URL(req.url).pathname === '/api/finance' ? Response.json({ ...data, syncing: false }) : new Response('no', { status: 404 })) });
    try {
      expect((await readFinance(`http://127.0.0.1:${mini.port}`)).accounts.map((a) => a.id)).toEqual(['U1', 'U2']);
    } finally {
      mini.stop(true);
    }
    await expect(readFinance(`http://127.0.0.1:${mini.port}`)).rejects.toThrow('Mini not reachable');
  });

  it('imports a statement once, by text or path', async () => {
    const first = await run({ action: 'import', text: FULL, name: 'U1234567_2025.csv' });
    expect(first).toMatch(/^Added [1-9]\d* transactions, [1-9]\d* holdings? \(0 already there\)$/);
    const count = (await readFinance()).txns.length;
    const file = path.join(home, 'stmt.csv');
    fs.writeFileSync(file, FULL);
    expect(await run({ action: 'import', path: file })).toMatch(/^Added 0 transactions, \d+ holdings? \([1-9]\d* already there\)$/);
    expect((await readFinance()).txns.length).toBe(count);
    expect(await run({ action: 'import', text: 'Date,Amount\n2026-01-01,5' })).toBe('Not an IB activity statement');
    expect(await run({ action: 'import' })).toBe('Give a statement path or text');
  });

  it('adds transactions and holdings without duplicates, marked as from Claude', async () => {
    const rows = [{ account: 'U3', date: '2026-04-01', type: 'dividend', symbol: 'MSFT', amount: 25, currency: 'USD', nokRate: 10 }];
    expect(await run({ action: 'add_transactions', rows })).toBe('Added 1 transaction, 0 holdings (0 already there)');
    expect(await run({ action: 'add_transactions', rows })).toBe('Added 0 transactions, 0 holdings (1 already there)');
    const d = await readFinance();
    expect(d.txns.filter((t) => t.accountId === 'U3')).toMatchObject([{ symbol: 'MSFT', amountNok: 250, source: 'Claude' }]);
    expect(d.accounts.find((a) => a.id === 'U3')?.source).toBe('Claude');
    const holdings = [{ account: 'U3', date: '2026-11-27', symbol: 'MSFT', quantity: 2, value: 800, cost: 600, currency: 'USD', nokRate: 10 }];
    expect(await run({ action: 'set_holdings', rows: holdings })).toBe('Added 0 transactions, 1 holding (0 already there)');
    await run({ action: 'set_holdings', rows: holdings });
    expect((await readFinance()).holdings.filter((h) => h.accountId === 'U3')).toMatchObject([{ symbol: 'MSFT', valueNok: 8000 }]);
  });

  it('refuses a bad row and saves nothing from that call', async () => {
    const before = await readFinance();
    const rows = [
      { account: 'U4', date: '2026-04-01', type: 'fee', name: 'Custody', amount: -5, currency: 'NOK' },
      { account: 'U4', date: '2026-04-02', type: 'fee', name: 'Custody', currency: 'NOK' },
    ];
    expect(await run({ action: 'add_transactions', rows })).toBe('Row 2: missing or invalid amount');
    expect(await readFinance()).toEqual(before);
  });

  it('adds through the mini on the laptop', async () => {
    const seen: unknown[] = [];
    const mini = Bun.serve({
      port: 0,
      fetch: async (req) => {
        seen.push([new URL(req.url).pathname, await req.json()]);
        return Response.json({ added: 1, holdings: 0, skipped: 0, message: 'Added 1 transaction, 0 holdings (0 already there)' });
      },
    });
    try {
      const r = await writeFinance('rows', { kind: 'transactions', rows: [{ account: 'U5' }] }, `http://127.0.0.1:${mini.port}`);
      expect(r.message).toBe('Added 1 transaction, 0 holdings (0 already there)');
      expect(seen).toEqual([['/api/finance/rows', { kind: 'transactions', rows: [{ account: 'U5' }] }]]);
    } finally {
      mini.stop(true);
    }
    await expect(writeFinance('import', { text: 'x' }, `http://127.0.0.1:${mini.port}`)).rejects.toThrow('Mini not reachable');
    expect((await readFinance()).accounts.some((a) => a.id === 'U5')).toBe(false);
  });
});
