import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'bun:test';
import type { UsageReport } from '../../../shared/protocol';
import { dayBars, limitRows, dayPeaks, tokens, tokenTotals } from './usageLogic';

const fixture = JSON.parse(readFileSync(new URL('../../../shared/fixtures/usage.json', import.meta.url), 'utf8')) as {
  now: number;
  report: UsageReport;
  expected: { account: string; limits: unknown; peaks: unknown; bars: unknown; totals: Record<string, string> }[];
};

describe('usage logic', () => {
  it('turns the shared fixture into the expected card values', () => {
    const { now, report, expected } = fixture;
    expect(report.accounts.map((a) => a.account)).toEqual(expected.map((e) => e.account) as never);
    report.accounts.forEach((a, i) => {
      const e = expected[i];
      expect(limitRows(a.latest, now)).toEqual(e.limits as never);
      expect(dayPeaks(a.series, now)).toEqual(e.peaks as never);
      expect(dayBars(a.days)).toEqual(e.bars as never);
      expect(Object.fromEntries(Object.entries(tokenTotals(a.days)).map(([k, v]) => [k, tokens(v)]))).toEqual(e.totals);
    });
  });
});
