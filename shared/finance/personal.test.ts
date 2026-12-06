import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  addSnapshot,
  applyChange,
  budgetSummary,
  cashSummary,
  emptyPersonal,
  incomeTotals,
  mergePayslips,
  mortgageSplit,
  netWorth,
  parseAnnual,
  parseNok,
  parsePayslip,
  personalText,
  recentPayslips,
  worthSeries,
  type NetWorth,
  type PersonalData,
} from './personal';

const fx = JSON.parse(readFileSync(new URL('../fixtures/personal.json', import.meta.url), 'utf8'));
const slip = (file: string) => readFileSync(new URL(`../fixtures/payslips/${file}`, import.meta.url), 'utf8');

describe('personal', () => {
  for (const c of fx.parseNok)
    it(`parseNok: ${JSON.stringify(c.text)}`, () => expect(parseNok(c.text)).toBe(c.expected));
  it('emptyPersonal has every section and fresh arrays', () => {
    const a = emptyPersonal();
    a.cash.push({ id: 'c1', name: 'Savings', bank: 'Example Bank', balance: 1000, asOf: '2026-01-01' });
    expect(emptyPersonal().cash).toEqual([]);
    expect(Object.keys(a).sort()).toEqual(['annual', 'budget', 'cash', 'mortgage', 'payslips', 'pension', 'snapshots']);
  });
  for (const c of fx.payslips)
    it(`parsePayslip: ${c.name}`, () => expect(parsePayslip(slip(c.file), `/some/dir/${c.file}`)).toEqual(c.expected));
  for (const c of fx.annual)
    it(`parseAnnual: ${c.name}`, () => expect(parseAnnual(slip(c.file), c.file)).toEqual(c.expected));
  const parse = (c: { parser: string; file?: string; text?: string; fileName: string }) =>
    (c.parser === 'annual' ? parseAnnual : parsePayslip)(c.text ?? slip(c.file ?? ''), c.fileName);
  for (const c of fx.monthFromText)
    it(`month from the text: ${c.name}`, () => {
      const p = parse(c) as { month?: string; year?: number } | null;
      expect(p?.month ?? p?.year).toBe(c.expected);
    });
  for (const c of fx.refused) it(`refuses: ${c.name}`, () => expect(parse(c)).toBeNull());
  for (const c of fx.mergePayslips)
    it(`mergePayslips: ${c.name}`, () => expect(mergePayslips(c.stored, c.incoming)).toEqual(c.expected));
  for (const c of fx.incomeTotals)
    it(`incomeTotals: ${c.name}`, () => expect(incomeTotals(c.data, c.year)).toEqual(c.expected));
  it('recentPayslips keeps the last months, oldest first', () => {
    const slips = ['2025-03', '2026-01', '2025-12', '2025-01'].map((month) => ({ ...fx.base.payslips[0], month }));
    expect(recentPayslips(slips, 3).map((p) => p.month)).toEqual(['2025-03', '2025-12', '2026-01']);
    expect(recentPayslips([], 12)).toEqual([]);
  });
  it('worthSeries keeps the last year for 1Y and everything for All, oldest first', () => {
    const snap = (day: string) => ({ day, cash: 0, investments: 0, equity: 0, pension: 0, total: 100 });
    const snaps = ['2026-06-01', '2025-06-01', '2025-12-01'].map(snap);
    expect(worthSeries(snaps, '1Y', '2026-07-01').map((s) => s.day)).toEqual(['2025-12-01', '2026-06-01']);
    expect(worthSeries(snaps, 'All', '2026-07-01').map((s) => s.day)).toEqual([
      '2025-06-01',
      '2025-12-01',
      '2026-06-01',
    ]);
    expect(worthSeries([], '1Y', '2026-07-01')).toEqual([]);
  });
  for (const c of fx.mortgageSplit)
    it(`mortgageSplit: ${c.name}`, () => expect(mortgageSplit(c.mortgage)).toEqual(c.expected));
  for (const c of fx.budgetSummary)
    it(`budgetSummary: ${c.name}`, () => expect(budgetSummary(c.data)).toEqual(c.expected));
  for (const c of fx.cashSummary) it(`cashSummary: ${c.name}`, () => expect(cashSummary(c.data)).toEqual(c.expected));
  const data = (name: string) => (name === 'base' ? structuredClone(fx.base) : emptyPersonal());
  for (const c of fx.netWorth)
    it(`netWorth: ${c.name}`, () => expect(netWorth(data(c.data), c.investments)).toEqual(c.expected));
  for (const c of fx.addSnapshot)
    it(`addSnapshot: ${c.name}`, () => {
      const out = c.values.reduce((d: PersonalData, v: NetWorth) => addSnapshot(d, c.day, v), data('base'));
      expect(out.snapshots).toEqual(c.expected);
    });
  for (const c of fx.applyChange)
    it(`applyChange: ${c.name}`, () => {
      const before = data('base');
      const out = applyChange(before, c.change, fx.applyChangeToday);
      expect(out).toEqual(c.error ? { error: c.error } : { data: { ...fx.base, ...c.expect } });
      expect(before).toEqual(fx.base);
    });
  it('personalText lists every section and the last snapshots', () => {
    const text = personalText(fx.base, 900000, 2026);
    expect(text).toContain('Income 2026 to date (1 payslips): gross 50000 NOK, tax 15000 NOK, net 35000 NOK');
    expect(text).toContain('- 2026: gross 50000 NOK, tax 15000 NOK, net 35000 NOK (from 1 payslips)');
    expect(text).toContain('Cash: 170000 NOK, covers');
    expect(text).toContain('- Savings (Example Bank): 150000 NOK as of 2026-11-01');
    expect(text).toContain('LTV 60%, equity 2000000 NOK');
    expect(text).toContain('Budget: income 35000 NOK (average of recent payslips)');
    expect(text).toContain('Pension: 400000 NOK as of 2026-11-01, employer rate 5%');
    expect(text).toContain(
      'Net worth: 3470000 NOK (cash 170000 NOK, investments 900000 NOK, home equity 2000000 NOK, pension 400000 NOK)',
    );
    expect(text).toContain('Recent snapshots:\n- 2026-11-30: 3460000 NOK');
  });
  it('personalText shows - for missing values', () => {
    const text = personalText(emptyPersonal(), null, 2026);
    expect(text).toContain('Income 2026 to date (0 payslips): gross -, tax -, net -');
    expect(text).toContain('covers - months');
    expect(text).not.toContain('Income per year');
    expect(text).not.toContain('Recent snapshots');
  });
  it('personalText gives only the sections asked for', () => {
    const text = personalText(fx.base, 900000, 2026, ['cash', 'worth']);
    expect(text.split('\n')[0]).toStartWith('Cash: 170000 NOK');
    expect(text).toEndWith('pension 400000 NOK)');
    expect(text).not.toContain('Income');
    expect(text).not.toContain('Mortgage');
  });
});
