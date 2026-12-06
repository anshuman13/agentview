import { describe, expect, it } from 'bun:test';
import { applyChange, emptyPersonal } from '../../../shared/finance/personal';
import { formChange, initialForm, readNumber, removeChange } from './personalForm';

const data = {
  ...emptyPersonal(),
  cash: [{ id: 'c1', name: 'Savings', bank: 'Example Bank', balance: 100000, asOf: '2026-01-01' }],
  budget: { income: null, lines: [{ id: 'b1', name: 'Food', amount: 5000 }] },
};

describe('personal form', () => {
  it('reads numbers as typed', () => {
    expect(readNumber('1 234,5')).toBe(1234.5);
    expect(readNumber('4.5')).toBe(4.5);
    expect(readNumber('')).toBeNull();
    expect(readNumber('abc')).toBeUndefined();
  });

  it('edits a cash account by id and the change applies', () => {
    const edit = { kind: 'cash' as const, account: data.cash[0] };
    const form = initialForm(edit, data);
    expect(form.values.balance).toBe('100000');
    const r = formChange(edit, { ...form, values: { ...form.values, balance: '120 000' } });
    if (!('change' in r)) throw new Error(r.error);
    expect(r.change).toEqual({
      kind: 'cash',
      id: 'c1',
      name: 'Savings',
      bank: 'Example Bank',
      balance: 120000,
      asOf: '2026-01-01',
    });
    const applied = applyChange(data, r.change, '2026-02-01');
    expect('data' in applied && applied.data.cash[0].balance).toBe(120000);
  });

  it('refuses a bad number and a missing name', () => {
    const edit = { kind: 'cash' as const };
    const form = initialForm(edit, data);
    expect(formChange(edit, { ...form, values: { ...form.values, name: 'New', balance: 'x' } })).toEqual({
      error: 'Balance (NOK) must be a number',
    });
    expect(formChange(edit, { ...form, values: { ...form.values, balance: '10' } })).toEqual({
      error: 'Name is needed',
    });
  });

  it('sends budget income null when empty and keeps line ids', () => {
    const edit = { kind: 'budget' as const };
    const form = initialForm(edit, data);
    const r = formChange(edit, {
      ...form,
      lines: [...form.lines, { name: 'Power', amount: '1500' }, { name: '', amount: '' }],
    });
    expect(r).toEqual({
      change: {
        kind: 'budget',
        income: null,
        lines: [
          { id: 'b1', name: 'Food', amount: 5000 },
          { name: 'Power', amount: 1500 },
        ],
      },
    });
  });

  it('builds a new payslip month with extras, and removes one', () => {
    const edit = { kind: 'payslip' as const };
    const form = initialForm(edit, data);
    const r = formChange(edit, {
      values: { ...form.values, month: '2026-03', gross: '50000' },
      lines: [{ name: 'On-call', amount: '2000' }],
    });
    expect(r).toEqual({
      change: {
        kind: 'payslip',
        month: '2026-03',
        payDate: null,
        gross: 50000,
        tax: null,
        net: null,
        base: null,
        extras: [{ label: 'On-call', amount: 2000 }],
      },
    });
    if (!('change' in r)) throw new Error(r.error);
    const applied = applyChange(data, r.change);
    expect('data' in applied && applied.data.payslips[0].edited).toBe(true);
    expect(removeChange({ kind: 'cash', account: data.cash[0] })).toEqual({ kind: 'cash', id: 'c1', remove: true });
    expect(removeChange({ kind: 'mortgage' })).toBeNull();
  });
});
