import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { addSnapshot, applyChange, budgetSummary, cashSummary, emptyPersonal, incomeTotals, mergePayslips, mortgageSplit, netWorth, parseAnnual, parseNok, parsePayslip, type NetWorth, type PersonalData } from './personal';

const fx = JSON.parse(readFileSync(new URL('./fixtures/personal.json', import.meta.url), 'utf8'));
const slip = (file: string) => readFileSync(new URL(`./fixtures/payslips/${file}`, import.meta.url), 'utf8');

describe('personal', () => {
  for (const c of fx.parseNok) it(`parseNok: ${JSON.stringify(c.text)}`, () => expect(parseNok(c.text)).toBe(c.expected));
  it('emptyPersonal has every section and fresh arrays', () => {
    const a = emptyPersonal();
    a.cash.push({ id: 'c1', name: 'Savings', bank: 'Example Bank', balance: 1000, asOf: '2026-01-01' });
    expect(emptyPersonal().cash).toEqual([]);
    expect(Object.keys(a).sort()).toEqual(['annual', 'budget', 'cash', 'mortgage', 'payslips', 'pension', 'snapshots']);
  });
  for (const c of fx.payslips) it(`parsePayslip: ${c.name}`, () => expect(parsePayslip(slip(c.file), `/some/dir/${c.file}`)).toEqual(c.expected));
  for (const c of fx.annual) it(`parseAnnual: ${c.name}`, () => expect(parseAnnual(slip(c.file), c.file)).toEqual(c.expected));
  it('takes the month from Periode when the file name has none', () => {
    expect(parsePayslip(slip('2026-03.txt'), 'slip.txt')?.month).toBe('2026-03');
    expect(parseAnnual(slip('annual-2025.txt'), 'statement.txt')?.year).toBe(2025);
  });
  it('leaves a field it cannot read empty', () => {
    const p = parsePayslip(slip('2026-03.txt').replace(/^Tab\..*$/gm, '').replace(/^\d{2}\.\d{2}\.\d{4}$/m, ''), '2026-03.txt');
    expect(p?.base).toBeNull();
    expect(p?.payDate).toBeNull();
    expect(p?.gross).toBe(52000);
  });
  it('refuses text that is not a payslip or annual statement', () => {
    expect(parsePayslip('Invoice\nTotal 1 000,00', 'x.txt')).toBeNull();
    expect(parsePayslip(slip('annual-2025.txt'), 'annual-2025.txt')).toBeNull();
    expect(parseAnnual(slip('2026-03.txt'), '2026-03.txt')).toBeNull();
  });
  for (const c of fx.mergePayslips) it(`mergePayslips: ${c.name}`, () => expect(mergePayslips(c.stored, c.incoming)).toEqual(c.expected));
  for (const c of fx.incomeTotals) it(`incomeTotals: ${c.name}`, () => expect(incomeTotals(c.data, c.year)).toEqual(c.expected));
  for (const c of fx.mortgageSplit) it(`mortgageSplit: ${c.name}`, () => expect(mortgageSplit(c.mortgage)).toEqual(c.expected));
  for (const c of fx.budgetSummary) it(`budgetSummary: ${c.name}`, () => expect(budgetSummary(c.data)).toEqual(c.expected));
  for (const c of fx.cashSummary) it(`cashSummary: ${c.name}`, () => expect(cashSummary(c.data)).toEqual(c.expected));
  const data = (name: string) => name === 'base' ? structuredClone(fx.base) : emptyPersonal();
  for (const c of fx.netWorth) it(`netWorth: ${c.name}`, () => expect(netWorth(data(c.data), c.investments)).toEqual(c.expected));
  for (const c of fx.addSnapshot) it(`addSnapshot: ${c.name}`, () => {
    const out = c.values.reduce((d: PersonalData, v: NetWorth) => addSnapshot(d, c.day, v), data('base'));
    expect(out.snapshots).toEqual(c.expected);
  });
  for (const c of fx.applyChange) it(`applyChange: ${c.name}`, () => {
    const before = data('base');
    const out = applyChange(before, c.change, fx.applyChangeToday);
    expect(out).toEqual(c.error ? { error: c.error } : { data: { ...fx.base, ...c.expect } });
    expect(before).toEqual(fx.base);
  });
});
