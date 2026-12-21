import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';
import type { FinanceData, TxnType } from '../../../../shared/finance/finance.js';

let home: string;
let financeTool: typeof import('./finance.js').financeTool;
let readFinance: typeof import('../../integrations/finance.js').readFinance;

const run = (args: Record<string, unknown>) => financeTool.handler(args as never, {} as never);

const txn = (key: string, date: string, type: TxnType, over = {}) => ({
  key,
  accountId: 'U1',
  date,
  type,
  symbol: 'AAPL',
  name: 'Apple',
  quantity: 0,
  price: 0,
  amount: 10,
  fee: 0,
  currency: 'USD',
  amountNok: 100,
  source: 's.csv',
  ...over,
});
const data: FinanceData = {
  accounts: [
    { id: 'U1', name: 'U1', baseCurrency: 'NOK', updatedAt: Date.now(), source: 'IB sync' },
    { id: 'U2', name: 'U2', baseCurrency: 'NOK', updatedAt: Date.now(), source: 'IB sync' },
  ],
  holdings: [
    {
      accountId: 'U1',
      symbol: 'AAPL',
      name: 'Apple',
      currency: 'USD',
      quantity: 10,
      costLocal: 1000,
      valueLocal: 2000,
      valueNok: 20000,
      day: '2026-11-27',
    },
    {
      accountId: 'U2',
      symbol: 'EQNR',
      name: 'Equinor',
      currency: 'NOK',
      quantity: 100,
      costLocal: 30000,
      valueLocal: 30000,
      valueNok: 30000,
      day: '2026-11-27',
    },
  ],
  txns: [
    txn('a', '2026-01-10', 'buy', { quantity: 10, price: 100, amount: -1000, fee: 1, amountNok: -10000 }),
    txn('b', '2026-03-01', 'dividend'),
    txn('c', '2026-06-01', 'dividend'),
    txn('d', '2026-02-01', 'deposit', {
      accountId: 'U2',
      symbol: '',
      name: '',
      amount: 5000,
      currency: 'NOK',
      amountNok: 5000,
    }),
  ],
  snapshots: [],
};

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-tool-'));
  stubEnv('HOME', home);
  fs.mkdirSync(path.join(home, '.agentview', 'finance'), { recursive: true });
  fs.writeFileSync(path.join(home, '.agentview', 'finance', 'finance.json'), JSON.stringify(data));
  ({ financeTool } = await import('./finance.js'));
  ({ readFinance } = await import('../../integrations/finance.js'));
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('finance tool', () => {
  it('reads through the mini on the laptop and reports an unreachable mini', async () => {
    const mini = Bun.serve({
      port: 0,
      fetch: (req) =>
        new URL(req.url).pathname === '/api/finance'
          ? Response.json({ ...data, syncing: false })
          : new Response('no', { status: 404 }),
    });
    try {
      expect((await readFinance(`http://127.0.0.1:${mini.port}`)).accounts.map((a) => a.id)).toEqual(['U1', 'U2']);
    } finally {
      mini.stop(true);
    }
    await expect(readFinance(`http://127.0.0.1:${mini.port}`)).rejects.toThrow('Mini not reachable');
  });

  it('adds transactions and holdings without duplicates, marked as from Claude', async () => {
    const rows = [
      { account: 'U3', date: '2026-04-01', type: 'dividend', symbol: 'MSFT', amount: 25, currency: 'USD', nokRate: 10 },
    ];
    expect(await run({ action: 'add_transactions', rows })).toBe('Added 1 transaction, 0 holdings (0 already there)');
    expect(await run({ action: 'add_transactions', rows })).toBe('Added 0 transactions, 0 holdings (1 already there)');
    const d = await readFinance();
    expect(d.txns.filter((t) => t.accountId === 'U3')).toMatchObject([
      { symbol: 'MSFT', amountNok: 250, source: 'Claude' },
    ]);
    expect(d.accounts.find((a) => a.id === 'U3')?.source).toBe('Claude');
    const holdings = [
      {
        account: 'U3',
        date: '2026-11-27',
        symbol: 'MSFT',
        quantity: 2,
        value: 800,
        cost: 600,
        currency: 'USD',
        nokRate: 10,
      },
    ];
    expect(await run({ action: 'set_holdings', rows: holdings })).toBe(
      'Added 0 transactions, 1 holding (0 already there)',
    );
    await run({ action: 'set_holdings', rows: holdings });
    expect((await readFinance()).holdings.filter((h) => h.accountId === 'U3')).toMatchObject([
      { symbol: 'MSFT', valueNok: 8000 },
    ]);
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
});

describe('finance tool, personal', () => {
  it('imports payslips from a folder and keeps no password', async () => {
    const folder = new URL('../../../../shared/fixtures/payslips', import.meta.url).pathname;
    const text = await run({ action: 'import_payslips', path: folder });
    expect(text).toStartWith('Imported payslips: 4 added, 0 replaced, 0 kept as edited by hand, 2 annual statements.');
    expect(text).toContain('Income per year:');
    expect(await run({ action: 'import_payslips', path: folder, password: 'secret-pw' })).toBe(
      `No payslip PDF files in ${folder}`,
    );
    expect(fs.readFileSync(path.join(home, '.agentview', 'finance', 'personal.json'), 'utf8')).not.toContain(
      'secret-pw',
    );
  });
});
