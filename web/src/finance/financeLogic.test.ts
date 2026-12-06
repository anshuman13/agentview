import { describe, expect, it } from 'bun:test';
import { pct } from './financeLogic';

describe('pct', () => {
  it('signs gains and keeps two decimals', () => {
    expect(pct(null)).toBe('-');
    expect(pct(1.5)).toBe('+1,50%');
    expect(pct(-0.256)).toBe(
      `${(-0.256).toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`,
    );
    expect(pct(0)).toBe('0,00%');
  });
});
