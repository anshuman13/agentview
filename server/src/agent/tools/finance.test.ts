import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';
import type { FinanceData, TxnType } from '../../../../shared/finance/finance.js';

let home: string;
let financeTool: typeof import('./finance.js').financeTool;
let stockReply: typeof import('./finance.js').stockReply;
let searchText: typeof import('./finance.js').searchText;
let readFinance: typeof import('../../integrations/finance.js').readFinance;
let writeFinance: typeof import('../../integrations/finance.js').writeFinance;
let readMarket: typeof import('../../integrations/market.js').readMarket;
let readStock: typeof import('../../integrations/market.js').readStock;
let sync: typeof import('../../integrations/financeSync.js');

const fx = JSON.parse(fs.readFileSync(new URL('../../../../shared/fixtures/finance.json', import.meta.url), 'utf8'));
const FULL = fx.parseActivityStatement
  .find((x: { name: string }) => x.name === 'trades, positions, dividends, tax, fees, deposits')
  .lines.join('\n');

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

const watch = (symbol: string, name: string, source = 'user') => ({
  symbol,
  name,
  conid: 1,
  exchange: 'NASDAQ',
  secType: 'STK',
  currency: 'USD',
  added: '2026-11-01',
  source,
});
const quote = (symbol: string, last: number, dayAbs: number, dayPct: number, ytdPct: number, high52: number) => ({
  symbol,
  last,
  at: 1,
  dayAbs,
  dayPct,
  ytdPct,
  high52,
  low52: null,
  divYield: null,
  hv: null,
  iv: null,
});
const gauge = (symbol: string, last: number) => ({ symbol, last, dayAbs: null, at: Date.UTC(2026, 10, 27, 21) });
const market = {
  watchlist: [watch('NVDA', 'NVIDIA', 'holding'), watch('SPY', 'SPDR S&P 500'), watch('QQQ', '')],
  quotes: {
    NVDA: quote('NVDA', 180, 2, 1.12, 34.2, 200),
    SPY: quote('SPY', 600, -6, -0.99, 14.3, 610),
    QQQ: quote('QQQ', 520, 1, 0.19, 20, 520),
  },
  gauges: { VIX9D: gauge('VIX9D', 21), VIX: gauge('VIX', 19), VIX3M: gauge('VIX3M', 20), VIX6M: gauge('VIX6M', 21.5) },
  earnings: {
    NVDA: {
      symbol: 'NVDA',
      nextDate: '2027-02-25',
      kind: 'recap',
      summary: 'Revenue up 62%.',
      at: '2026-11-19',
      checkedAt: 1,
    },
  },
  options: {
    NVDA: {
      symbol: 'NVDA',
      expiry: '2027-01-15',
      strike: 180,
      at: Date.UTC(2026, 10, 25, 15),
      call: { bid: 12.1, ask: 12.4, iv: 48.31, delta: 0.52, theta: -0.08, breakEven: 192.25 },
      put: { bid: 10.5, ask: 10.8, iv: 47.9, delta: -0.48, theta: -0.07, breakEven: 169.35 },
    },
  },
  sync: { lastRun: Date.UTC(2026, 10, 27, 21, 30) },
};
const rogBars = [
  { day: '2026-11-26', close: 270 },
  { day: '2026-11-27', close: 272.5 },
];
const nvdaBars = [
  { day: '2026-11-25', close: 178 },
  { day: '2026-11-26', close: 179.25 },
  { day: '2026-11-27', close: 180.5 },
];

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-tool-'));
  stubEnv('HOME', home);
  fs.mkdirSync(path.join(home, '.agentview', 'finance'), { recursive: true });
  fs.writeFileSync(path.join(home, '.agentview', 'finance', 'finance.json'), JSON.stringify(data));
  fs.writeFileSync(path.join(home, '.agentview', 'finance', 'market.json'), JSON.stringify(market));
  fs.mkdirSync(path.join(home, '.agentview', 'finance', 'history'));
  fs.writeFileSync(path.join(home, '.agentview', 'finance', 'history', 'NVDA.json'), JSON.stringify(nvdaBars));
  fs.writeFileSync(path.join(home, '.agentview', 'finance', 'history', 'ROG.EBS.json'), JSON.stringify(rogBars));
  fs.writeFileSync(
    path.join(home, '.agentview', 'finance', 'world.json'),
    JSON.stringify({ opened: [{ key: 'ROG.EBS', conid: 1234, secType: 'STK', quote: 'SMART', at: 1, name: 'Roche' }] }),
  );
  ({ financeTool, stockReply, searchText } = await import('./finance.js'));
  ({ readFinance, writeFinance } = await import('../../integrations/finance.js'));
  ({ readMarket, readStock } = await import('../../integrations/market.js'));
  sync = await import('../../integrations/financeSync.js');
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
    expect(await run({ action: 'holdings' })).toBe(
      '- U2 EQNR Equinor: 100, 30000 NOK (60%), NOK, cost 30000 NOK, gain 0 NOK (0%)\n- U1 AAPL Apple: 10, 20000 NOK (40%), USD, cost 10000 NOK, gain 10000 NOK (100%)',
    );
    expect(await run({ action: 'holdings', account: 'U1' })).toBe(
      '- U1 AAPL Apple: 10, 20000 NOK (40%), USD, cost 10000 NOK, gain 10000 NOK (100%)',
    );
    expect(await run({ action: 'holdings', account: 'U9' })).toBe('No account U9. Accounts: U1, U2.');
  });

  it('lists transactions newest first with filters and a limit', async () => {
    expect(await run({ action: 'transactions', account: 'U1', type: 'buy' })).toBe(
      '1 transaction, newest first:\n- 2026-01-10 U1 buy AAPL Apple 10 @ 100: -1000 USD (-10000 NOK), fee 1 USD',
    );
    expect(await run({ action: 'transactions', from: '2026-02-01', to: '2026-03-01' })).toBe(
      '2 transactions, newest first:\n- 2026-03-01 U1 dividend AAPL Apple: 10 USD (100 NOK)\n- 2026-02-01 U2 deposit: 5000 NOK',
    );
    expect(await run({ action: 'transactions', limit: 1 })).toBe(
      '1 of 4 transactions, newest first:\n- 2026-06-01 U1 dividend AAPL Apple: 10 USD (100 NOK)',
    );
    expect(await run({ action: 'transactions', type: 'tax' })).toBe('No transactions.');
  });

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

  it('imports a statement once, by text or path', async () => {
    const first = await run({ action: 'import', text: FULL, name: 'U1234567_2025.csv' });
    expect(first).toMatch(/^Added [1-9]\d* transactions, [1-9]\d* holdings? \(0 already there\)$/);
    const count = (await readFinance()).txns.length;
    const file = path.join(home, 'stmt.csv');
    fs.writeFileSync(file, FULL);
    expect(await run({ action: 'import', path: file })).toMatch(
      /^Added 0 transactions, \d+ holdings? \([1-9]\d* already there\)$/,
    );
    expect((await readFinance()).txns.length).toBe(count);
    expect(await run({ action: 'import', text: 'Date,Amount\n2026-01-01,5' })).toBe('Not an IB activity statement');
    expect(await run({ action: 'import' })).toBe('Give a statement path or text');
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

  it('adds through the mini on the laptop', async () => {
    const seen: unknown[] = [];
    const mini = Bun.serve({
      port: 0,
      fetch: async (req) => {
        seen.push([new URL(req.url).pathname, await req.json()]);
        return Response.json({
          added: 1,
          holdings: 0,
          skipped: 0,
          message: 'Added 1 transaction, 0 holdings (0 already there)',
        });
      },
    });
    try {
      const r = await writeFinance(
        'rows',
        { kind: 'transactions', rows: [{ account: 'U5' }] },
        `http://127.0.0.1:${mini.port}`,
      );
      expect(r.message).toBe('Added 1 transaction, 0 holdings (0 already there)');
      expect(seen).toEqual([['/api/finance/rows', { kind: 'transactions', rows: [{ account: 'U5' }] }]]);
    } finally {
      mini.stop(true);
    }
    await expect(writeFinance('import', { text: 'x' }, `http://127.0.0.1:${mini.port}`)).rejects.toThrow(
      'Mini not reachable',
    );
    expect((await readFinance()).accounts.some((a) => a.id === 'U5')).toBe(false);
  });

  it('lists the watchlist with its quote numbers, sorted', async () => {
    expect(await run({ action: 'watchlist', sort: 'day' })).toBe(
      [
        '3 symbols:',
        '- NVDA NVIDIA (holding): 180.00, day +2.00 (+1.12%), YTD +34.20%, -10.00% from 52-week high',
        '- QQQ (user): 520.00, day +1.00 (+0.19%), YTD +20.00%, +0.00% from 52-week high',
        '- SPY SPDR S&P 500 (user): 600.00, day -6.00 (-0.99%), YTD +14.30%, -1.64% from 52-week high',
      ].join('\n'),
    );
    expect((await run({ action: 'watchlist' })).split('\n')[1]).toStartWith('- NVDA');
  });

  it('gives one stock with its earnings recap and options', async () => {
    expect(await run({ action: 'stock', symbol: 'nvda' })).toBe(
      [
        'NVDA NVIDIA (STK on NASDAQ, USD, holding)',
        'Quote at 1970-01-01T00:00Z (after hours): last 180.00 (day +2.00, +1.12%), YTD +34.20%, 52-week high 200.00 (-10.00%), implied volatility 48.11% (from options).',
        'Not held.',
        'Latest earnings recap 2026-11-19: Revenue up 62%.',
        'Next report: 2027-02-25.',
        'Options as of 2026-11-25T15:00Z, expiry 2027-01-15, strike 180.00: call bid 12.10, ask 12.40, IV 48.31%, delta 0.520, theta -0.080, break-even 192.25; put bid 10.50, ask 10.80, IV 47.90%, delta -0.480, theta -0.070, break-even 169.35.',
      ].join('\n'),
    );
    expect((await run({ action: 'stock', symbol: 'SPY' })).split('\n').slice(3)).toEqual([
      'No earnings: an ETF.',
      'No options snapshot.',
    ]);
    expect(await run({ action: 'stock', symbol: 'TSLA' })).toBe('TSLA is not on the watchlist');
    expect(await run({ action: 'stock' })).toBe('Give a symbol');
  });

  it('gives daily closes for a watchlist symbol', async () => {
    expect(await run({ action: 'history', symbol: 'nvda', from: '2026-11-26' })).toBe(
      'NVDA: 2 daily closes, 2026-11-26 to 2026-11-27:\n2026-11-26 179.25\n2026-11-27 180.50',
    );
    expect(await run({ action: 'history', symbol: 'SPY' })).toBe('No closes for SPY.');
    expect(await run({ action: 'history', symbol: 'ZZZZ' })).toBe(
      'ZZZZ is not on the watchlist, Markets or opened. Search for it and pass its conid.',
    );
    expect(await run({ action: 'history' })).toBe('Give a symbol, a Markets key or a conid');
  });

  it('gives the VIX term structure, SPY and QQQ', async () => {
    expect(await run({ action: 'market' })).toBe(
      [
        'VIX term structure at 2026-11-27T21:00Z: 9D VIX9D 21.00, 30D VIX 19.00, 3M VIX3M 20.00, 6M VIX6M 21.50',
        'Stress: short end above 3M.',
        'SPY: 600.00, day -6.00 (-0.99%), YTD +14.30%',
        'QQQ: 520.00, day +1.00 (+0.19%), YTD +20.00%',
        'Last market sync: 2026-11-27T21:30Z',
      ].join('\n'),
    );
  });

  it('reads the market and a stock through the mini on the laptop', async () => {
    const seen: string[] = [];
    const mini = Bun.serve({
      port: 0,
      fetch: (req) => {
        const u = new URL(req.url);
        seen.push(u.pathname + u.search);
        if (u.pathname === '/api/finance/market') return Response.json({ ...market, closes: {}, syncing: false });
        if (u.pathname === '/api/finance') return Response.json({ ...data, syncing: false });
        if (u.searchParams.get('symbol') === 'NVDA')
          return Response.json({
            entry: market.watchlist[0],
            quote: null,
            bars: nvdaBars,
            earnings: null,
            options: market.options.NVDA,
          });
        return Response.json({ error: 'TSLA is not on the watchlist' }, { status: 404 });
      },
    });
    const remote = `http://127.0.0.1:${mini.port}`;
    try {
      expect((await readMarket(remote)).watchlist.map((e) => e.symbol)).toEqual(['NVDA', 'SPY', 'QQQ']);
      expect((await readStock('NVDA', remote)).bars).toEqual(nvdaBars);
      await expect(readStock('TSLA', remote)).rejects.toThrow('TSLA is not on the watchlist');
      expect(seen).toEqual(['/api/finance/market', '/api/finance/stock?symbol=NVDA', '/api/finance/stock?symbol=TSLA']);
      const text = await stockReply('NVDA', remote);
      expect(text).toContain(
        'Quote: implied volatility 48.11% (from options).\nNot held.\nEarnings not checked yet.\nOptions as of 2026-11-25T15:00Z',
      );
      expect(seen.slice(3).sort()).toEqual(['/api/finance', '/api/finance/stock?symbol=NVDA']);
    } finally {
      mini.stop(true);
    }
    await expect(readMarket(remote)).rejects.toThrow('Mini not reachable');
  });

  it('gives closes for an opened key and for its conid', async () => {
    const closes = 'ROG.EBS: 2 daily closes, 2026-11-26 to 2026-11-27:\n2026-11-26 270.00\n2026-11-27 272.50';
    expect(await run({ action: 'history', symbol: 'rog.ebs' })).toBe(closes);
    expect(await run({ action: 'history', conid: 1234 })).toBe(closes);
    expect(await run({ action: 'history', conid: 999 })).toBe('symbol and conid are required');
  });

  it('gives the Markets page and asks for a search query', async () => {
    const text = await run({ action: 'markets' });
    expect(text).toContain('Macro');
    expect(text).toContain('not synced yet');
    expect(await run({ action: 'search' })).toBe('Give a query');
  });

  it('lists search hits with their conids', async () => {
    expect(
      searchText('roche', [{ symbol: 'ROG', conid: 1234, exchange: 'EBS', secType: 'STK', name: 'ROCHE HOLDING AG' }]),
    ).toBe('IB contracts for roche:\n- ROG: conid 1234, STK on EBS, ROCHE HOLDING AG');
    expect(searchText('zzz', [])).toBe('IB found nothing for zzz.');
  });

  it('reads Markets, searches and opens through the mini on the laptop', async () => {
    const seen: unknown[] = [];
    const mini = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const u = new URL(req.url);
        seen.push(req.method === 'POST' ? [u.pathname + u.search, await req.json()] : u.pathname + u.search);
        if (u.pathname === '/api/finance/world')
          return Response.json({ macro: { rows: [], asOf: null, error: null }, syncing: false });
        if (u.pathname === '/api/finance/search')
          return Response.json([{ symbol: 'ROG', conid: 1234, exchange: 'EBS', secType: 'STK', name: 'Roche' }]);
        if (u.pathname === '/api/finance/open') return Response.json({ key: 'ROG.EBS' });
        return Response.json({ key: 'ROG.EBS', row: null, bars: rogBars, status: 'ok', reason: null });
      },
    });
    const remote = `http://127.0.0.1:${mini.port}`;
    try {
      expect((await sync.readWorld(remote)).macro.rows).toEqual([]);
      expect((await sync.readSearch('roche holding', remote)).map((h) => h.conid)).toEqual([1234]);
      expect(await sync.openNow({ conid: 1234, symbol: 'ROG' }, remote)).toEqual({ key: 'ROG.EBS' });
      expect((await sync.readInstrument('ROG.EBS', remote)).bars).toEqual(rogBars);
      expect(seen).toEqual([
        '/api/finance/world',
        '/api/finance/search?q=roche%20holding',
        ['/api/finance/open?wait=1', { conid: 1234, symbol: 'ROG' }],
        '/api/finance/instrument?key=ROG.EBS',
      ]);
    } finally {
      mini.stop(true);
    }
    await expect(sync.readWorld(remote)).rejects.toThrow('Mini not reachable');
  });
});

describe('finance tool, personal', () => {
  it('reads the empty snapshot', async () => {
    const text = await run({ action: 'personal' });
    expect(text).toContain('to date (0 payslips): gross -, tax -, net -');
    expect(text).toContain('Net worth: 58000 NOK (cash 0 NOK, investments 58000 NOK');
  });

  it('adds, changes and removes a cash account and refuses a missing one with the list', async () => {
    expect(await run({ action: 'set_cash', name: 'Savings', bank: 'Example Bank', balance: 100000 })).toStartWith(
      'Cash: 100000 NOK',
    );
    const added = await run({ action: 'set_cash', name: 'savings', add: 100000 });
    expect(added).toContain('- Savings (Example Bank): 200000 NOK');
    expect(added).toContain('Net worth: 258000 NOK (cash 200000 NOK, investments 58000 NOK');
    expect(added).not.toContain('Mortgage');
    expect(await run({ action: 'set_cash', name: 'Holiday', add: 1000 })).toBe(
      'No cash account named Holiday. Accounts: Savings',
    );
    expect(await run({ action: 'set_cash', name: 'Savings', remove: true })).toStartWith('Cash: 0 NOK');
  });

  it('sets the mortgage, budget and pension and clears with null', async () => {
    const m = await run({
      action: 'set_mortgage',
      propertyValue: 4000000,
      balance: 3000000,
      ratePct: 5,
      termYears: 25,
    });
    expect(m).toContain('LTV 75%, equity 1000000 NOK');
    expect(m).toContain('Net worth: 1058000 NOK');
    expect(await run({ action: 'set_mortgage', ratePct: 600 })).toBe('ratePct must be between 0 and 100');
    const b = await run({ action: 'set_budget', income: 40000, lines: [{ name: 'Food', amount: 9000 }] });
    expect(b).toContain('Budget: income 40000 NOK');
    expect(b).toContain('- Food: 9000 NOK');
    expect(await run({ action: 'set_pension', ratePct: 7, balance: 200000, asOf: '2026-11-01' })).toStartWith(
      'Pension: 200000 NOK as of 2026-11-01, employer rate 7%',
    );
    expect(await run({ action: 'set_pension', balance: null })).toStartWith('Pension: - as of 2026-11-01');
  });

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
