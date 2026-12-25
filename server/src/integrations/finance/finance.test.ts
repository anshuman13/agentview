import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';
import { summary } from '../../../../shared/finance/finance.js';
import { fxKey } from '../../../../shared/finance/world.js';
import { saveBars } from './market.js';

const fx = JSON.parse(fs.readFileSync(new URL('../../../../shared/fixtures/finance.json', import.meta.url), 'utf8'));
const statement = (name: string) => {
  const c = fx.parseActivityStatement.find((x: { name: string }) => x.name === name);
  return (c.bom ? '﻿' : '') + c.lines.join(c.crlf ? '\r\n' : '\n');
};
const FULL = statement('trades, positions, dividends, tax, fees, deposits');
const BANK = statement('a bank CSV is refused');

let home: string;
let finance: typeof import('./finance.js');
const dir = () => path.join(home, '.mekk', 'finance');
const uploads = () => (fs.existsSync(path.join(dir(), 'uploads')) ? fs.readdirSync(path.join(dir(), 'uploads')) : []);
const upload = (text: string, name = 'U1234567_2025.csv') =>
  finance.uploadStatement(new Request('http://x', { method: 'POST', body: text }), name);

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-'));
  stubEnv('HOME', home);
  finance = await import('./finance.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => fs.rmSync(dir(), { recursive: true, force: true }));

describe('finance store', () => {
  it('saves an upload and its original, and a second upload adds nothing', async () => {
    const total = 'Your total did not change: no NOK rate for USD on 2025-12-31';
    expect((await upload(FULL)).message).toBe(`Added 9 transactions, 1 holding (0 already there). ${total}`);
    expect((await upload(FULL)).message).toBe(`Added 0 transactions, 1 holding (9 already there). ${total}`);
    const d = await finance.financeData();
    expect([d.txns.length, d.holdings.length, d.accounts.map((a) => a.id)]).toEqual([9, 1, ['U1234567']]);
    expect(uploads()).toHaveLength(1);
    expect(uploads()[0]).toMatch(/^\d{4}-\d{2}-\d{2}-U1234567_2025\.csv$/);
    expect(d.accounts[0].source).toBe(uploads()[0]);
  });

  it('refuses a file that is not a statement and keeps nothing', async () => {
    await expect(upload(BANK, 'bank.csv')).rejects.toThrow('Not an IB activity statement');
    expect(uploads()).toEqual([]);
    expect(fs.existsSync(path.join(dir(), 'finance.json'))).toBe(false);
  });

  it('refuses an upload over 20 MB', async () => {
    await expect(upload('x'.repeat(20_000_001))).rejects.toThrow('Statements over 20 MB cannot be added');
  });

  it('adds rows marked Claude, twice without duplicates, and refuses a bad row whole', async () => {
    const c = fx.cleanRows[0];
    expect((await finance.addRows('transactions', c.rows)).message).toBe(
      'Added 3 transactions, 0 holdings (0 already there)',
    );
    expect((await finance.addRows('transactions', c.rows)).skipped).toBe(3);
    const bad = [...c.rows, { account: 'U1', date: '2024-01-01', type: 'buy', symbol: 'X', currency: 'USD' }];
    await expect(finance.addRows('transactions', bad)).rejects.toThrow('Row 4: missing or invalid amount');
    await expect(finance.addRows('trades', c.rows)).rejects.toThrow('kind must be transactions or holdings');
    const d = await finance.financeData();
    expect(d.txns).toHaveLength(3);
    expect(d.txns.every((t) => t.source === 'Claude')).toBe(true);
  });
});

describe('a statement and the total', () => {
  const held = (day: string, valueLocal: number, rate: number | null, conid?: number) => ({
    accountId: 'U1234567',
    symbol: 'ACME',
    name: 'Acme',
    currency: 'USD',
    quantity: 10,
    costLocal: 1000,
    valueLocal,
    valueNok: rate && valueLocal * rate,
    day,
    ...(conid && { conid }),
  });
  const synced = (day: string) => {
    const account = { id: 'U1234567', name: 'U1234567', baseCurrency: 'NOK', updatedAt: 0, source: 'IB sync' };
    return finance.saveImports([{ account, holdings: [held(day, 1300, 10, 7)], txns: [] }]);
  };
  const positions = (value: number, rate = '') =>
    [
      'Statement,Header,Field Name,Field Value',
      'Statement,Data,Title,Activity Statement',
      'Statement,Data,Period,"January 1, 2025 - December 31, 2025"',
      'Account Information,Header,Field Name,Field Value',
      'Account Information,Data,Account,U1234567',
      'Account Information,Data,Base Currency,NOK',
      'Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Cost Basis,Value',
      `Open Positions,Data,Summary,Stocks,USD,ACME,10,1000,${value}`,
      ...(rate
        ? ['Base Currency Exchange Rate,Header,Currency,Rate', `Base Currency Exchange Rate,Data,USD,${rate}`]
        : []),
    ].join('\n');
  const total = async () => summary(await finance.financeData()).totalNok;

  it('keeps the synced holdings of the same day', async () => {
    await synced('2025-12-31');
    expect((await upload(positions(1300))).message).toEndWith(
      'Your total did not change: the synced holdings of 2025-12-31 stay',
    );
    expect(await total()).toBe(13_000);
  });

  it('keeps the total for an old statement and for a newer one that holds only a part', async () => {
    await synced('2026-01-05');
    expect((await upload(positions(900, '10'))).message).toEndWith('Your total did not change');
    expect(await total()).toBe(13_000);
    fs.rmSync(dir(), { recursive: true, force: true });
    await synced('2025-12-30');
    expect((await upload(positions(900, '10'))).message).toContain('worth less than the synced ones');
    expect((await upload(positions(1500))).message).toEndWith(
      'no NOK rate for USD on 2025-12-31, so the older holdings stay',
    );
    expect(await total()).toBe(13_000);
  });

  it('counts a day only the statement has with the rate of that day', async () => {
    fs.mkdirSync(path.join(dir(), 'history'), { recursive: true });
    await saveBars(fxKey('USD', 'NOK'), [
      { day: '2025-12-30', close: 11 },
      { day: '2026-01-02', close: 12 },
    ]);
    expect((await upload(positions(1300))).message).toEndWith(
      'Your total went up by 14 300 NOK: it now counts the holdings of 2025-12-31',
    );
    expect(await total()).toBe(14_300);
    await upload(positions(1300, '10.5'));
    expect(await total()).toBe(13_650);
  });
});
