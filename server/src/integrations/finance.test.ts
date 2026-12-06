import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';

const fx = JSON.parse(fs.readFileSync(new URL('../../../shared/fixtures/finance.json', import.meta.url), 'utf8'));
const statement = (name: string) => {
  const c = fx.parseActivityStatement.find((x: { name: string }) => x.name === name);
  return (c.bom ? '﻿' : '') + c.lines.join(c.crlf ? '\r\n' : '\n');
};
const FULL = statement('trades, positions, dividends, tax, fees, deposits');
const BANK = statement('a bank CSV is refused');

let home: string;
let finance: typeof import('./finance.js');
const dir = () => path.join(home, '.agentview', 'finance');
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
  it('starts empty', async () =>
    expect(await finance.financeData()).toEqual({ accounts: [], holdings: [], txns: [], snapshots: [] }));

  it('saves an upload and its original, and a second upload adds nothing', async () => {
    expect((await upload(FULL)).message).toBe('Added 9 transactions, 1 holding (0 already there)');
    expect((await upload(FULL)).message).toBe('Added 0 transactions, 1 holding (9 already there)');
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

  it('imports a statement by path or text without duplicates', async () => {
    const file = path.join(home, 'stmt.csv');
    fs.writeFileSync(file, FULL);
    expect((await finance.importFile({ path: file })).added).toBe(9);
    expect((await finance.importFile({ text: FULL, name: 'again.csv' })).skipped).toBe(9);
    await expect(finance.importFile({ path: path.join(home, 'missing.csv') })).rejects.toThrow('No file at');
    await expect(finance.importFile({})).rejects.toThrow('Give a statement path or text');
    expect((await finance.financeData()).txns).toHaveLength(9);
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

  it('records a sync error on the account and keeps its data', async () => {
    await upload(FULL);
    await finance.recordSyncError('U1234567', 'IB connector not connected', 5000);
    const d = await finance.financeData();
    expect(d.accounts[0].lastError).toEqual({ message: 'IB connector not connected', at: 5000 });
    expect(d.txns).toHaveLength(9);
  });
});
