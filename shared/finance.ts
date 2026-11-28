// Interactive Brokers portfolio data, kept by the server on the mini in ~/.agentview/finance. Android mirrors the view logic in FinanceLogic.kt.

export const TXN_TYPES = ['buy', 'sell', 'dividend', 'fee', 'interest', 'deposit', 'withdrawal', 'tax', 'other'] as const;
export type TxnType = (typeof TXN_TYPES)[number];

// source: 'IB sync', the statement file name, or 'Claude' for rows the agent tool added. lastError: the last failed sync, kept with the old data.
export type Account = { id: string; name: string; baseCurrency: string; updatedAt: number; source: string; lastError?: { message: string; at: number } };

// day is YYYY-MM-DD. Local amounts are in currency; valueNok is null when no NOK value is known.
export type Holding = {
  accountId: string;
  symbol: string;
  name: string;
  currency: string;
  quantity: number;
  costLocal: number;
  valueLocal: number;
  valueNok: number | null;
  day: string;
};

// key: IB's trade or transaction id, else a hash of the row (txnKey). date is YYYY-MM-DD.
// amount is the signed cash effect without the fee (a buy is negative, a dividend positive); fee is a positive size.
export type Txn = {
  key: string;
  accountId: string;
  date: string;
  type: TxnType;
  symbol: string;
  name: string;
  quantity: number;
  price: number;
  amount: number;
  fee: number;
  currency: string;
  amountNok: number | null;
  source: string;
};

export type Snapshot = { accountId: string; day: string; valueNok: number };

export type FinanceData = { accounts: Account[]; holdings: Holding[]; txns: Txn[]; snapshots: Snapshot[] };

export const emptyFinance = (): FinanceData => ({ accounts: [], holdings: [], txns: [], snapshots: [] });

export const NOT_STATEMENT = 'Not an IB activity statement';

// What one statement file holds. Txn keys are left empty for mergeImport to fill with txnKey.
export type StatementImport = { account: Account; holdings: Holding[]; txns: Txn[] };

// Reads "1,234.56", "1.234,56", "1 234,56" and "12,5". A lone comma before exactly three digits is a thousands separator.
export const parseAmount = (s: string): number => {
  let t = (s ?? '').replace(/[\s ']/g, '');
  const dot = t.lastIndexOf('.');
  const comma = t.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) t = dot > comma ? t.replace(/,/g, '') : t.replace(/\./g, '').replace(',', '.');
  else if (comma >= 0) t = (t.split(',').length > 2 || /,\d{3}$/.test(t)) ? t.replace(/,/g, '') : t.replace(',', '.');
  else if (t.split('.').length > 2) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
};

const csvRows = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
};

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// "January 1, 2025 - December 31, 2025" or "2025-12-31" gives the last day as YYYY-MM-DD.
const periodEnd = (period: string): string => {
  const last = period.split(' - ').pop()?.trim() ?? '';
  if (/^\d{4}-\d{2}-\d{2}/.test(last)) return last.slice(0, 10);
  const m = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(last);
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 0;
  return m && month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
};

const TXN_SECTIONS: Record<string, TxnType> = {
  Dividends: 'dividend',
  'Payment In Lieu Of Dividends': 'dividend',
  'Withholding Tax': 'tax',
  Fees: 'fee',
  'Other Fees': 'fee',
  Interest: 'interest',
  'Deposits & Withdrawals': 'deposit',
};

// The IB activity statement CSV: each row is section, Header|Data|SubTotal|Total, then the fields named by the section's last Header row.
export const parseActivityStatement = (text: string, source: string): StatementImport | null => {
  const rows = csvRows(text);
  if (rows[0]?.[0] !== 'Statement' || rows[0]?.[1] !== 'Header') return null;
  const headers: Record<string, string[]> = {};
  const data: { section: string; f: Record<string, string> }[] = [];
  for (const [section, kind, ...cells] of rows) {
    if (kind === 'Header') headers[section] = cells;
    else if (kind === 'Data' && headers[section]) data.push({ section, f: Object.fromEntries(headers[section].map((h, i) => [h, cells[i] ?? ''])) });
  }
  const field = (section: string, name: string) => data.find((d) => d.section === section && d.f['Field Name'] === name)?.f['Field Value'] ?? '';
  if (!/activity/i.test(field('Statement', 'Title'))) return null;
  const id = field('Account Information', 'Account');
  if (!id) return null;
  const baseCurrency = field('Account Information', 'Base Currency') || 'NOK';
  const day = periodEnd(field('Statement', 'Period'));
  const names: Record<string, string> = {};
  for (const d of data) if (d.section === 'Financial Instrument Information' && d.f.Symbol) names[d.f.Symbol] = d.f.Description;
  const nok = (amount: number, currency: string) => (currency === 'NOK' ? amount : null);
  const txn = (t: Omit<Txn, 'key' | 'accountId' | 'amountNok' | 'source'>): Txn => ({ key: '', accountId: id, ...t, amountNok: nok(t.amount, t.currency), source });
  const holdings: Holding[] = [];
  const txns: Txn[] = [];
  for (const { section, f } of data) {
    const currency = f.Currency ?? '';
    if (section === 'Open Positions' && f.DataDiscriminator === 'Summary') {
      const valueLocal = parseAmount(f.Value);
      holdings.push({ accountId: id, symbol: f.Symbol, name: names[f.Symbol] ?? f.Symbol, currency, quantity: parseAmount(f.Quantity), costLocal: parseAmount(f['Cost Basis']), valueLocal, valueNok: nok(valueLocal, currency), day });
    } else if (section === 'Trades' && (f.DataDiscriminator === 'Order' || f.DataDiscriminator === 'Trade')) {
      const quantity = parseAmount(f.Quantity);
      const type: TxnType = f['Asset Category'] === 'Forex' ? 'other' : quantity < 0 ? 'sell' : 'buy';
      txns.push(txn({ date: (f['Date/Time'] ?? '').slice(0, 10), type, symbol: f.Symbol, name: names[f.Symbol] ?? f.Symbol, quantity: Math.abs(quantity), price: parseAmount(f['T. Price']), amount: parseAmount(f.Proceeds), fee: Math.abs(parseAmount(f['Comm/Fee'])), currency }));
    } else if (TXN_SECTIONS[section] && currency && !currency.startsWith('Total')) {
      const amount = parseAmount(f.Amount);
      const type = TXN_SECTIONS[section] === 'deposit' && amount < 0 ? 'withdrawal' : TXN_SECTIONS[section];
      const symbol = /^([^\s(]+)\(/.exec(f.Description ?? '')?.[1] ?? '';
      txns.push(txn({ date: (f.Date || f['Settle Date'] || '').slice(0, 10), type, symbol, name: names[symbol] ?? f.Description ?? '', quantity: 0, price: 0, amount, fee: 0, currency }));
    }
  }
  return { account: { id, name: field('Account Information', 'Name') || id, baseCurrency, updatedAt: 0, source }, holdings, txns };
};
