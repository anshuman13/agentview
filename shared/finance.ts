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

// The IB connector tools the daily sync may call; every other tool of the server is disallowed.
export const IB_TOOL_PREFIX = 'mcp__claude_ai_Interactive_Brokers_IBKR__';
export const IB_READ_TOOLS = [
  'get_account_summary', 'get_account_balances', 'get_account_positions', 'get_account_trades', 'get_account_orders',
  'get_pa_performance_all_periods', 'get_pa_allocation', 'get_price_snapshot', 'search_contracts',
] as const;

export const IB_SYNC_PROMPT = [
  'Use the Interactive Brokers tools to read my account. Only read; never place, draft or change an order, alert or watchlist.',
  'Call get_account_summary, get_account_balances, get_account_positions, get_account_trades with period YEAR_TO_DATE and with LAST_QUARTER, and get_pa_performance_all_periods.',
  'Answer with one JSON object and nothing else, copying the fields from the tool answers unchanged:',
  '{"currency": summary currency, "net_liquidation": summary net_liquidation,',
  ' "balances": [{"currency", "exchange_rate"} for each balance],',
  ' "positions": [{"contract_id", "contract_description", "position", "market_value", "currency", "average_price"} for each position],',
  ' "trades": [{"trade_id", "symbol", "company_name", "sec_type", "currency", "side", "size", "price", "net_amount", "commission", "trade_time"} for each trade, both periods],',
  ' "nav": {"dates": the 1Y period dates, "nav": the 1Y period nav}}',
].join('\n');

export type IbSyncImport = StatementImport & { snapshots: Snapshot[] };

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? parseAmount(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const ibDay = (s: string) => (/^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '');

// The sync answer (IB_SYNC_PROMPT) as rows for accountId on day (YYYY-MM-DD); null when it holds no JSON object. Malformed rows are dropped.
export const parseIbSync = (text: string, accountId: string, day: string): IbSyncImport | null => {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(m[0]);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = 'IB sync';
  const baseCurrency = str(raw.currency) || 'NOK';
  const rates: Record<string, number> = { [baseCurrency]: 1 };
  for (const b of list(raw.balances)) {
    const rate = num(b.exchange_rate);
    if (str(b.currency) && str(b.currency) !== 'BASE' && rate) rates[str(b.currency)] = rate;
  }
  const holdings: Holding[] = [];
  for (const p of list(raw.positions)) {
    const desc = str(p.contract_description);
    const quantity = num(p.position);
    const valueLocal = num(p.market_value);
    const currency = str(p.currency);
    if (!desc || quantity === null || valueLocal === null || !currency) continue;
    const rate = rates[currency];
    holdings.push({ accountId, symbol: desc.split(/\s/)[0], name: desc, currency, quantity, costLocal: (num(p.average_price) ?? 0) * quantity, valueLocal, valueNok: rate ? valueLocal * rate : null, day });
  }
  const txns: Txn[] = [];
  for (const t of list(raw.trades)) {
    const key = str(t.trade_id);
    const date = ibDay(str(t.trade_time));
    const side = str(t.side).toUpperCase();
    const quantity = num(t.size);
    const price = num(t.price);
    const currency = str(t.currency);
    if (!key || !date || (side !== 'BUY' && side !== 'SELL') || quantity === null || price === null || !currency) continue;
    const size = Math.abs(num(t.net_amount) ?? quantity * price);
    const amount = side === 'BUY' ? -size : size;
    const type: TxnType = str(t.sec_type) === 'CASH' ? 'other' : side === 'BUY' ? 'buy' : 'sell';
    const symbol = str(t.symbol);
    txns.push({ key, accountId, date, type, symbol, name: str(t.company_name) || symbol, quantity: Math.abs(quantity), price, amount, fee: Math.abs(num(t.commission) ?? 0), currency, amountNok: currency === 'NOK' ? amount : null, source });
  }
  let snapshots: Snapshot[] = [];
  const nav = raw.nav && typeof raw.nav === 'object' ? (raw.nav as Record<string, unknown>) : {};
  const dates = Array.isArray(nav.dates) ? nav.dates : [];
  const values = Array.isArray(nav.nav) ? nav.nav : [];
  dates.forEach((d, i) => {
    const valueNok = num(values[i]);
    if (ibDay(str(d)) && valueNok !== null) snapshots.push({ accountId, day: ibDay(str(d)), valueNok });
  });
  const total = num(raw.net_liquidation);
  if (total !== null && day) snapshots = [...snapshots.filter((s) => s.day !== day), { accountId, day, valueNok: total }];
  return { account: { id: accountId, name: accountId, baseCurrency, updatedAt: 0, source }, holdings, txns, snapshots };
};
