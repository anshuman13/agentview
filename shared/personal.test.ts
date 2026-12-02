import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { emptyPersonal, parseNok } from './personal';

const fx = JSON.parse(readFileSync(new URL('./fixtures/personal.json', import.meta.url), 'utf8'));

describe('personal', () => {
  for (const c of fx.parseNok) it(`parseNok: ${JSON.stringify(c.text)}`, () => expect(parseNok(c.text)).toBe(c.expected));
  it('emptyPersonal has every section and fresh arrays', () => {
    const a = emptyPersonal();
    a.cash.push({ id: 'c1', name: 'Savings', bank: 'Example Bank', balance: 1000, asOf: '2026-01-01' });
    expect(emptyPersonal().cash).toEqual([]);
    expect(Object.keys(a).sort()).toEqual(['annual', 'budget', 'cash', 'mortgage', 'payslips', 'pension', 'snapshots']);
  });
});
