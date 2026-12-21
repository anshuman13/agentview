import { each } from '../testEach';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  cleanRows,
  dividendsAndFees,
  emptyFinance,
  financeAsk,
  financeText,
  filterTxns,
  HOLDING_SORTS,
  holdingRows,
  IB_READ_TOOLS,
  lineTone,
  mergeImport,
  parseActivityStatement,
  parseAmount,
  parseIbSync,
  staleness,
  summary,
  syncErrorHint,
  tradeGap,
  txnKey,
  valueSeries,
  type FinanceImport,
  type Txn,
} from './finance';

const fx = JSON.parse(readFileSync(new URL('../fixtures/finance.json', import.meta.url), 'utf8'));

describe('finance', () => {
  each('parseAmount', fx.parseAmount, (c) => expect(parseAmount(c.text)).toBe(c.expected));
  each('parseActivityStatement', fx.parseActivityStatement, (c) => {
    const text = (c.bom ? '﻿' : '') + c.lines.join(c.crlf ? '\r\n' : '\n');
    expect(parseActivityStatement(text, c.source)).toEqual(c.expected);
  });
  each('parseIbSync', fx.parseIbSync, (c) => expect(parseIbSync(c.text, c.accountId, c.day)).toEqual(c.expected));
  const named = (ref: string | FinanceImport): FinanceImport => {
    if (typeof ref !== 'string') return ref;
    const [kind, name] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
    return fx[kind === 'sync' ? 'parseIbSync' : 'parseActivityStatement'].find((c: { name: string }) => c.name === name)
      .expected;
  };
  each('mergeImport', fx.mergeImport, (c) => {
    let data = c.start ?? emptyFinance();
    let last = { added: 0, skipped: 0 };
    for (const ref of c.imports) ({ data, ...last } = mergeImport(data, named(ref), 1000));
    const { account, ...counts } = c.expected;
    expect({
      txns: data.txns.length,
      holdings: data.holdings.length,
      snapshots: data.snapshots.length,
      added: last.added,
      skipped: last.skipped,
    }).toEqual(counts);
    expect(data.accounts).toEqual([account]);
    expect(data.txns.every((t: Txn) => t.key)).toBe(true);
  });
  it('txnKey keeps an IB id and hashes rows without one', () => {
    const t = named('statement:trades, positions, dividends, tax, fees, deposits').txns[0];
    expect(txnKey({ ...t, key: 'T-9' })).toBe('T-9');
    expect(txnKey(t)).toMatch(/^h:[0-9a-f]{8}$/);
    expect(txnKey({ ...t, quantity: t.quantity + 1 })).not.toBe(txnKey(t));
  });
  each('cleanRows', fx.cleanRows, (c) => expect(cleanRows(c.kind, c.rows, c.day)).toEqual(c.expected));
  it('cleanRows added twice merges without duplicates', () => {
    const c = fx.cleanRows[0];
    let data = emptyFinance();
    for (let i = 0; i < 2; i++)
      for (const imp of (cleanRows(c.kind, c.rows, c.day) as { imports: FinanceImport[] }).imports)
        data = mergeImport(data, imp, 1000).data;
    expect(data.txns.length).toBe(3);
    expect(data.accounts.map((a) => a.source)).toEqual(['Claude', 'Claude']);
  });
  it('summary totals NOK per account and currency from the latest holdings', () =>
    expect(summary(fx.views.data)).toEqual(fx.views.summary));
  each('holdingRows: sorted by', HOLDING_SORTS, (sort) =>
    expect(holdingRows(fx.views.data, sort).map((r) => r.symbol)).toEqual(fx.views.holdingRows[sort]),
  );
  it('holdingRows: cost, gain and weight in NOK', () => {
    const round = (n: number | null) => (n === null ? null : Math.round(n * 1e6) / 1e6);
    for (const r of holdingRows(fx.views.data))
      expect({ ...r, gainPct: round(r.gainPct) }).toEqual(fx.views.holdingRows.rows[r.symbol]);
  });
  it('summary of no data', () =>
    expect(summary(emptyFinance())).toEqual({ totalNok: 0, byAccount: [], byCurrency: [], missingNok: 0, note: '' }));
  each('tradeGap', fx.tradeGap.cases, (c) => expect(tradeGap(fx.tradeGap.data, c.symbol)).toBe(c.expected));
  it('tradeGap without transactions uses the holding day', () =>
    expect(tradeGap({ ...fx.tradeGap.data, txns: [] }, fx.tradeGap.noTxns.symbol)).toBe(fx.tradeGap.noTxns.expected));
  each('staleness', fx.staleness, (c) => expect(staleness({ updatedAt: c.updatedAt }, c.now)).toEqual(c.expected));
  const tv = fx.txnViews;
  each('filterTxns', tv.filterTxns, (c) =>
    expect(filterTxns(tv.txns, c.filter).map((t: Txn) => t.key)).toEqual(c.keys),
  );
  it('filterTxns leaves its input unsorted', () => {
    const txns = [...tv.txns];
    filterTxns(txns);
    expect(txns).toEqual(tv.txns);
  });
  it('dividendsAndFees totals per year and dividends per instrument in NOK', () =>
    expect(dividendsAndFees({ ...emptyFinance(), txns: tv.txns })).toEqual(tv.dividendsAndFees));
  const vs = fx.valueSeries;
  each('valueSeries', vs.cases, (c) => expect(valueSeries(vs.snapshots, c.range, vs.today)).toEqual(c.points));
  it('valueSeries of no snapshots', () => expect(valueSeries([], '1M', vs.today)).toEqual([]));
  each('lineTone', fx.lineTone, (c) => expect(lineTone(c.change)).toBe(c.expected));
  each('financeAsk', fx.financeAsk, (c) => expect(financeAsk(c.data, c.now, c.hidden)).toBe(c.expected));
  it('a hidden financeAsk has no holdings, NOK value or trade', () => {
    const c = fx.financeAsk.find((x: { hidden?: boolean }) => x.hidden);
    expect(c.data.holdings.length).toBeGreaterThan(0);
    expect(c.expected).not.toMatch(/NOK|Holdings|Transactions|U1234567/);
  });
  it('financeAsk ends with financeText and leaves orders to the user', () => {
    const c = fx.financeAsk[0];
    expect(c.expected.endsWith(`\n\n${financeText(c.data, c.now)}`)).toBe(true);
    expect(c.expected).toContain('leave every trade decision to me');
    expect(financeText(emptyFinance(), 0)).toBe('No finance data yet.');
  });
  it('syncErrorHint asks for the connector sign-in only when it is not connected', () => {
    expect(syncErrorHint('IB connector not connected')).toBe('Sign in to the IB connector in claude.ai');
    expect(syncErrorHint('IB sync timed out')).toBe('');
  });
  it('IB_READ_TOOLS holds only read tools', () =>
    expect(IB_READ_TOOLS.every((t) => /^(get|search)_/.test(t))).toBe(true));
});
