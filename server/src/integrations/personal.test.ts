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
