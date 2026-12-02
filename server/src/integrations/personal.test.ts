import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';

let home: string;
let personal: typeof import('./personal.js');
const dir = () => path.join(home, '.agentview', 'finance');
const file = () => path.join(dir(), 'personal.json');
const NOON = new Date(2026, 2, 3, 12).getTime();

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'personal-'));
  stubEnv('HOME', home);
  personal = await import('./personal.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => fs.rmSync(dir(), { recursive: true, force: true }));

describe('personal store', () => {
  it('starts empty and writes nothing on read', async () => {
    expect((await personal.personalData()).cash).toEqual([]);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('writes a change to personal.json with the day snapshot and reads it back', async () => {
    const r = await personal.changePersonal({ kind: 'cash', name: 'Savings', balance: 100_000 }, NOON);
    expect(r.netWorth).toEqual({ cash: 100_000, investments: 0, equity: 0, pension: 0, total: 100_000 });
    const added = await personal.changePersonal({ kind: 'cash', name: 'savings', add: 50_000 }, NOON + 1000);
    expect(added.netWorth.total).toBe(150_000);
    const stored = JSON.parse(fs.readFileSync(file(), 'utf8'));
    expect(stored.cash).toEqual([{ id: 'c1', name: 'Savings', bank: '', balance: 150_000, asOf: '2026-03-03' }]);
    expect(stored.snapshots).toEqual([{ day: '2026-03-03', cash: 150_000, investments: 0, equity: 0, pension: 0, total: 150_000 }]);
    expect(await personal.personalData()).toEqual(stored);
  });

  it('counts the portfolio total as investments', async () => {
    fs.mkdirSync(dir(), { recursive: true });
    const holding = { accountId: 'U1', symbol: 'ABC', name: 'ABC', currency: 'NOK', quantity: 10, costLocal: 10_000, valueLocal: 20_000, valueNok: 20_000, day: '2026-03-01' };
    fs.writeFileSync(path.join(dir(), 'finance.json'), JSON.stringify({ accounts: [], holdings: [holding], txns: [], snapshots: [] }));
    expect((await personal.changePersonal({ kind: 'pension', balance: 30_000 }, NOON)).netWorth).toMatchObject({ investments: 20_000, pension: 30_000, total: 50_000 });
  });

  it('refuses a bad change and leaves the file alone', async () => {
    await personal.changePersonal({ kind: 'cash', name: 'Savings', balance: 1000 }, NOON);
    const before = fs.readFileSync(file(), 'utf8');
    await expect(personal.changePersonal({ kind: 'cash', name: 'Holiday', add: 10 }, NOON)).rejects.toThrow('No cash account named Holiday. Accounts: Savings');
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
  });

  it('keeps one snapshot per day', async () => {
    await personal.changePersonal({ kind: 'cash', name: 'Savings', balance: 1000 }, NOON);
    await personal.snapshotNetWorth(NOON + 86_400_000);
    await personal.snapshotNetWorth(NOON + 86_400_000 + 1000);
    expect((await personal.personalData()).snapshots.map((s) => s.day)).toEqual(['2026-03-03', '2026-03-04']);
  });
});

describe('importPayslips', () => {
  const fixtures = path.join(import.meta.dir, '..', '..', '..', 'shared', 'fixtures', 'payslips');
  const textDir = () => path.join(dir(), 'payslips', 'text');
  const copy = (names: string[]) => {
    fs.mkdirSync(textDir(), { recursive: true });
    for (const n of names) fs.copyFileSync(path.join(fixtures, n), path.join(textDir(), n));
  };

  it('imports payslips and annual statements from the default folder', async () => {
    copy(fs.readdirSync(fixtures));
    fs.writeFileSync(path.join(textDir(), 'notes.md'), 'ignored');
    const r = await personal.importPayslips({}, NOON);
    expect(r).toMatchObject({ added: 4, replaced: 0, skipped: 0, annual: 2, refused: [] });
    const d = await personal.personalData();
    expect(d.payslips.map((p) => p.month)).toEqual(['2026-03', '2026-04', '2026-06', '2026-07']);
    expect(d.annual.map((a) => a.year)).toEqual([2024, 2025]);
    expect(d.snapshots.map((s) => s.day)).toEqual(['2026-03-03']);
  });

  it('replaces re-imported months and annual years but keeps months edited by hand', async () => {
    copy(['2026-03.txt', '2026-04.txt', 'annual-2025.txt']);
    await personal.importPayslips({ path: textDir() }, NOON);
    await personal.changePersonal({ kind: 'payslip', month: '2026-03', gross: 1 }, NOON);
    const r = await personal.importPayslips({ path: textDir() }, NOON);
    expect(r).toMatchObject({ added: 0, replaced: 1, skipped: 1, annual: 1 });
    const d = await personal.personalData();
    expect(d.payslips.find((p) => p.month === '2026-03')?.gross).toBe(1);
    expect(d.annual).toHaveLength(1);
  });

  it('imports one file and lists the files it could not read', async () => {
    copy(['2026-06.txt']);
    fs.writeFileSync(path.join(textDir(), '2026-05.txt'), 'hello');
    expect(await personal.importPayslips({ path: path.join(textDir(), '2026-06.txt') }, NOON)).toMatchObject({ added: 1, refused: [] });
    expect(await personal.importPayslips({ path: textDir() }, NOON)).toMatchObject({ replaced: 1, refused: ['2026-05.txt'] });
  });

  it('refuses text that is not a payslip and a missing path', async () => {
    fs.mkdirSync(textDir(), { recursive: true });
    const other = path.join(textDir(), '2026-05.txt');
    fs.writeFileSync(other, 'hello');
    await expect(personal.importPayslips({ path: other }, NOON)).rejects.toThrow('Not an SD Worx payslip');
    await expect(personal.importPayslips({ path: path.join(home, 'nope') }, NOON)).rejects.toThrow('No such file or folder');
    expect(fs.existsSync(file())).toBe(false);
  });
});
