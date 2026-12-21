import { describe, expect, it } from 'bun:test';
import { emptyPersonal } from '../../../shared/finance/personal';
import { formChange, initialForm } from './personalForm';

const data = {
  ...emptyPersonal(),
  cash: [{ id: 'c1', name: 'Savings', bank: 'Example Bank', balance: 100000, asOf: '2026-01-01' }],
  budget: { income: null, lines: [{ id: 'b1', name: 'Food', amount: 5000 }] },
};

describe('personal form', () => {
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
});
