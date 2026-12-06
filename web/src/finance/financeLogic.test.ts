import { describe, expect, it } from 'bun:test';
import { newestAsOf, ownAsOf, pct } from './financeLogic';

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

describe('Markets as of', () => {
  const H = 3_600_000;
  it('the header takes the newest section time', () => {
    expect(newestAsOf([null, 5 * H, 7 * H])).toBe(7 * H);
    expect(newestAsOf([null, null])).toBeNull();
  });
  it('a section names its own time only when it is more than an hour from the header', () => {
    expect(ownAsOf(6.5 * H, 7 * H)).toBe(false);
    expect(ownAsOf(6 * H, 7 * H)).toBe(false);
    expect(ownAsOf(6 * H - 1, 7 * H)).toBe(true);
    expect(ownAsOf(null, 7 * H)).toBe(false);
  });
});
