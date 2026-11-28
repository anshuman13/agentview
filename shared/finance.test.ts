import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { cleanRows, emptyFinance, IB_READ_TOOLS, mergeImport, parseActivityStatement, parseAmount, parseIbSync, txnKey, type FinanceImport, type Txn } from './finance';

const fx = JSON.parse(readFileSync(new URL('./fixtures/finance.json', import.meta.url), 'utf8'));

describe('finance', () => {
  for (const c of fx.parseAmount) it(`parseAmount: ${c.text}`, () => expect(parseAmount(c.text)).toBe(c.expected));
  for (const c of fx.parseActivityStatement) it(`parseActivityStatement: ${c.name}`, () => {
    const text = (c.bom ? '﻿' : '') + c.lines.join(c.crlf ? '\r\n' : '\n');
    expect(parseActivityStatement(text, c.source)).toEqual(c.expected);
  });
  for (const c of fx.parseIbSync) it(`parseIbSync: ${c.name}`, () => expect(parseIbSync(c.text, c.accountId, c.day)).toEqual(c.expected));
  const named = (ref: string | FinanceImport): FinanceImport => {
    if (typeof ref !== 'string') return ref;
    const [kind, name] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
    return fx[kind === 'sync' ? 'parseIbSync' : 'parseActivityStatement'].find((c: { name: string }) => c.name === name).expected;
  };
  for (const c of fx.mergeImport) it(`mergeImport: ${c.name}`, () => {
    let data = c.start ?? emptyFinance();
    let last = { added: 0, skipped: 0 };
    for (const ref of c.imports) ({ data, ...last } = mergeImport(data, named(ref), 1000));
    const { account, ...counts } = c.expected;
    expect({ txns: data.txns.length, holdings: data.holdings.length, snapshots: data.snapshots.length, added: last.added, skipped: last.skipped }).toEqual(counts);
    expect(data.accounts).toEqual([account]);
    expect(data.txns.every((t: Txn) => t.key)).toBe(true);
  });
  it('txnKey keeps an IB id and hashes rows without one', () => {
    const t = named('statement:trades, positions, dividends, tax, fees, deposits').txns[0];
    expect(txnKey({ ...t, key: 'T-9' })).toBe('T-9');
    expect(txnKey(t)).toMatch(/^h:[0-9a-f]{8}$/);
    expect(txnKey({ ...t, quantity: t.quantity + 1 })).not.toBe(txnKey(t));
  });
  for (const c of fx.cleanRows) it(`cleanRows: ${c.name}`, () => expect(cleanRows(c.kind, c.rows, c.day)).toEqual(c.expected));
  it('cleanRows added twice merges without duplicates', () => {
    const c = fx.cleanRows[0];
    let data = emptyFinance();
    for (let i = 0; i < 2; i++) for (const imp of (cleanRows(c.kind, c.rows, c.day) as { imports: FinanceImport[] }).imports) data = mergeImport(data, imp, 1000).data;
    expect(data.txns.length).toBe(3);
    expect(data.accounts.map((a) => a.source)).toEqual(['Claude', 'Claude']);
  });
  it('IB_READ_TOOLS holds only read tools', () => expect(IB_READ_TOOLS.every((t) => /^(get|search)_/.test(t))).toBe(true));
});
