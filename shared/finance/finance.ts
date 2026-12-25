// Interactive Brokers portfolio data, kept by the server on the mini in ~/.mekk/finance. Android mirrors the view logic in FinanceLogic.kt.

export const TXN_TYPES = [
  'buy',
  'sell',
  'dividend',
  'fee',
  'interest',
  'deposit',
  'withdrawal',
  'tax',
  'other',
] as const;
export type TxnType = (typeof TXN_TYPES)[number];

// source: 'IB sync', the statement file name, or 'Claude' for rows the agent tool added. lastError: the last failed sync, kept with the old data.
export type Account = {
  id: string;
  name: string;
  baseCurrency: string;
  updatedAt: number;
  source: string;
  lastError?: { message: string; at: number };
};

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
  conid?: number;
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

// twr: IB's cumulative time-weighted return since the start of its 1Y period (0.205 is +20.5%), when the sync read it.
export type Snapshot = { accountId: string; day: string; valueNok: number; twr?: number };

export type FinanceData = { accounts: Account[]; holdings: Holding[]; txns: Txn[]; snapshots: Snapshot[] };

export const emptyFinance = (): FinanceData => ({ accounts: [], holdings: [], txns: [], snapshots: [] });

export const NOT_STATEMENT = 'Not an IB activity statement';

// What one statement file holds. Txn keys are left empty for mergeImport to fill with txnKey.
export type StatementImport = { account: Account; holdings: Holding[]; txns: Txn[] };

export const parseAmount = (s: string): number => {
  let t = (s ?? '').replace(/[\s ']/g, '');
  const dot = t.lastIndexOf('.');
  const comma = t.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) t = dot > comma ? t.replace(/,/g, '') : t.replace(/\./g, '').replace(',', '.');
  else if (comma >= 0) t = t.split(',').length > 2 || /,\d{3}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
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
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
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

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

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

export const parseActivityStatement = (text: string, source: string): StatementImport | null => {
  const rows = csvRows(text);
  if (rows[0]?.[0] !== 'Statement' || rows[0]?.[1] !== 'Header') return null;
  const headers: Record<string, string[]> = {};
  const data: { section: string; f: Record<string, string> }[] = [];
  for (const [section, kind, ...cells] of rows) {
    if (kind === 'Header') headers[section] = cells;
    else if (kind === 'Data' && headers[section])
      data.push({ section, f: Object.fromEntries(headers[section].map((h, i) => [h, cells[i] ?? ''])) });
  }
  const field = (section: string, name: string) =>
    data.find((d) => d.section === section && d.f['Field Name'] === name)?.f['Field Value'] ?? '';
  if (!/activity/i.test(field('Statement', 'Title'))) return null;
  const id = field('Account Information', 'Account');
  if (!id) return null;
  const baseCurrency = field('Account Information', 'Base Currency') || 'NOK';
  const day = periodEnd(field('Statement', 'Period'));
  const names: Record<string, string> = {};
  for (const d of data)
    if (d.section === 'Financial Instrument Information' && d.f.Symbol) names[d.f.Symbol] = d.f.Description;
  const nok = (amount: number, currency: string) => (currency === 'NOK' ? amount : null);
  // The rates of the last day, in the base currency.
  const rates: Record<string, number> = { [baseCurrency]: 1 };
  for (const d of data)
    if (d.section === 'Base Currency Exchange Rate') rates[d.f.Currency ?? ''] = parseAmount(d.f.Rate ?? '');
  const txn = (t: Omit<Txn, 'key' | 'accountId' | 'amountNok' | 'source'>): Txn => ({
    key: '',
    accountId: id,
    ...t,
    amountNok: nok(t.amount, t.currency),
    source,
  });
  const holdings: Holding[] = [];
  const txns: Txn[] = [];
  for (const { section, f } of data) {
    const currency = f.Currency ?? '';
    if (section === 'Open Positions' && f.DataDiscriminator === 'Summary') {
      const valueLocal = parseAmount(f.Value);
      holdings.push({
        accountId: id,
        symbol: f.Symbol,
        name: names[f.Symbol] ?? f.Symbol,
        currency,
        quantity: parseAmount(f.Quantity),
        costLocal: parseAmount(f['Cost Basis']),
        valueLocal,
        valueNok:
          nok(valueLocal, currency) ??
          (rates[currency] && rates.NOK ? (valueLocal * rates[currency]) / rates.NOK : null),
        day,
      });
    } else if (section === 'Trades' && (f.DataDiscriminator === 'Order' || f.DataDiscriminator === 'Trade')) {
      const quantity = parseAmount(f.Quantity);
      const type: TxnType = f['Asset Category'] === 'Forex' ? 'other' : quantity < 0 ? 'sell' : 'buy';
      txns.push(
        txn({
          date: (f['Date/Time'] ?? '').slice(0, 10),
          type,
          symbol: f.Symbol,
          name: names[f.Symbol] ?? f.Symbol,
          quantity: Math.abs(quantity),
          price: parseAmount(f['T. Price']),
          amount: parseAmount(f.Proceeds),
          fee: Math.abs(parseAmount(f['Comm/Fee'])),
          currency,
        }),
      );
    } else if (TXN_SECTIONS[section] && currency && !currency.startsWith('Total')) {
      const amount = parseAmount(f.Amount);
      const type = TXN_SECTIONS[section] === 'deposit' && amount < 0 ? 'withdrawal' : TXN_SECTIONS[section];
      const symbol = /^([^\s(]+)\(/.exec(f.Description ?? '')?.[1] ?? '';
      txns.push(
        txn({
          date: (f.Date || f['Settle Date'] || '').slice(0, 10),
          type,
          symbol,
          name: names[symbol] ?? f.Description ?? '',
          quantity: 0,
          price: 0,
          amount,
          fee: 0,
          currency,
        }),
      );
    }
  }
  return {
    account: { id, name: field('Account Information', 'Name') || id, baseCurrency, updatedAt: 0, source },
    holdings,
    txns,
  };
};

// The IB connector tools the daily sync may call; every other tool of the server is disallowed.
export const IB_TOOL_PREFIX = 'mcp__claude_ai_Interactive_Brokers_IBKR__';
export const IB_READ_TOOLS = [
  'get_account_summary',
  'get_account_balances',
  'get_account_positions',
  'get_account_trades',
  'get_account_orders',
  'get_pa_performance_all_periods',
  'get_pa_allocation',
  'get_price_snapshot',
  'search_contracts',
] as const;

// Every tool the IB connector serves, as recorded; a query disallows each one it does not allow.
export const IB_TOOLS = [
  ...IB_READ_TOOLS,
  'create_alert',
  'create_order_instruction',
  'create_saved_screener',
  'create_watchlist',
  'delete_alert',
  'delete_order_instruction',
  'delete_saved_screener',
  'delete_watchlist',
  'edit_watchlist',
  'get_alert',
  'get_alerts',
  'get_combo_identifier',
  'get_company_connections',
  'get_company_themes',
  'get_earnings_insight',
  'get_flow_type',
  'get_option_data',
  'get_option_parameters',
  'get_order_instructions',
  'get_price_history',
  'get_saved_screener',
  'get_screener_asset_classes',
  'get_screener_capabilities',
  'get_screener_industries',
  'get_screener_templates',
  'get_screener_themes',
  'get_theme_details',
  'get_watchlist',
  'get_watchlists',
  'list_saved_screeners',
  'preview_screener',
  'provide_customer_feedback',
  'run_saved_screener',
  'search_earnings_insights',
  'search_futures',
  'search_investment_topics',
  'set_alert_status',
  'update_alert',
  'update_saved_screener',
  'whats_new',
] as const;

export const ibToolLists = (names: readonly string[]) => ({
  allowed: names.map((t) => IB_TOOL_PREFIX + t),
  disallowed: IB_TOOLS.filter((t) => !names.includes(t)).map((t) => IB_TOOL_PREFIX + t),
});

export const IB_SYNC_PROMPT = [
  'Use the Interactive Brokers tools to read my account. Only read; never place, draft or change an order, alert or watchlist.',
  'Call get_account_summary, get_account_balances, get_account_positions, get_account_trades with period YEAR_TO_DATE and with LAST_QUARTER, and get_pa_performance_all_periods.',
  'Answer with one JSON object and nothing else, copying the fields from the tool answers unchanged:',
  '{"currency": summary currency, "net_liquidation": summary net_liquidation,',
  ' "balances": [{"currency", "exchange_rate"} for each balance],',
  ' "positions": [{"contract_id", "contract_description", "position", "market_value", "currency", "average_price"} for each position],',
  ' "trades": [{"trade_id", "symbol", "company_name", "sec_type", "currency", "side", "size", "price", "net_amount", "commission", "trade_time"} for each trade, both periods],',
  ' "nav": {"dates": the 1Y period dates, "nav": the 1Y period nav, "cps": the 1Y period cps}}',
].join('\n');

export type IbSyncImport = StatementImport & { snapshots: Snapshot[] };

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? parseAmount(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [];
const ibDay = (s: string) =>
  /^\d{8}$/.test(s)
    ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`
    : /^\d{4}-\d{2}-\d{2}/.test(s)
      ? s.slice(0, 10)
      : '';

export const parseIbSync = (text: string, accountId: string, day: string): IbSyncImport | null => {
  const raw = jsonObject(text);
  if (!raw) return null;
  const baseCurrency = str(raw.currency) || 'NOK';
  const rates = ibRates(raw.balances, baseCurrency);
  const holdings = list(raw.positions).flatMap((p) => ibHolding(p, rates, accountId, day) ?? []);
  const txns = list(raw.trades).flatMap((t) => ibTrade(t, accountId) ?? []);
  const snapshots = withTotal(navSnapshots(raw.nav, accountId), num(raw.net_liquidation), accountId, day);
  return {
    account: { id: accountId, name: accountId, baseCurrency, updatedAt: 0, source: IB_SYNC },
    holdings,
    txns,
    snapshots,
  };
};

const IB_SYNC = 'IB sync';
const CLAUDE = 'Claude';

const jsonObject = (text: string): Record<string, unknown> | null => {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const raw = JSON.parse(m[0]);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
};

const ibRates = (balances: unknown, baseCurrency: string): Record<string, number> => {
  const rates: Record<string, number> = { [baseCurrency]: 1 };
  for (const b of list(balances)) {
    const rate = num(b.exchange_rate);
    if (str(b.currency) && str(b.currency) !== 'BASE' && rate) rates[str(b.currency)] = rate;
  }
  return rates;
};

const ibHolding = (
  p: Record<string, unknown>,
  rates: Record<string, number>,
  accountId: string,
  day: string,
): Holding | null => {
  const desc = str(p.contract_description);
  const quantity = num(p.position);
  const valueLocal = num(p.market_value);
  const currency = str(p.currency);
  if (!desc || quantity === null || valueLocal === null || !currency) return null;
  const rate = rates[currency];
  const conid = num(p.contract_id);
  return {
    accountId,
    symbol: desc.split(/\s/)[0],
    name: desc,
    currency,
    quantity,
    costLocal: (num(p.average_price) ?? 0) * quantity,
    valueLocal,
    valueNok: rate ? valueLocal * rate : null,
    day,
    ...(conid ? { conid } : {}),
  };
};

const ibTrade = (t: Record<string, unknown>, accountId: string): Txn | null => {
  const key = str(t.trade_id);
  const date = ibDay(str(t.trade_time));
  const side = str(t.side).toUpperCase();
  const quantity = num(t.size);
  const price = num(t.price);
  const currency = str(t.currency);
  if (!key || !date || (side !== 'BUY' && side !== 'SELL') || quantity === null || price === null || !currency)
    return null;
  const size = Math.abs(num(t.net_amount) ?? quantity * price);
  const amount = side === 'BUY' ? -size : size;
  const type: TxnType = str(t.sec_type) === 'CASH' ? 'other' : side === 'BUY' ? 'buy' : 'sell';
  const symbol = str(t.symbol);
  return {
    key,
    accountId,
    date,
    type,
    symbol,
    name: str(t.company_name) || symbol,
    quantity: Math.abs(quantity),
    price,
    amount,
    fee: Math.abs(num(t.commission) ?? 0),
    currency,
    amountNok: currency === 'NOK' ? amount : null,
    source: IB_SYNC,
  };
};

const navSnapshots = (navField: unknown, accountId: string): Snapshot[] => {
  const nav = navField && typeof navField === 'object' ? (navField as Record<string, unknown>) : {};
  const values = Array.isArray(nav.nav) ? nav.nav : [];
  const cps = Array.isArray(nav.cps) ? nav.cps : [];
  return (Array.isArray(nav.dates) ? nav.dates : []).flatMap((d, i) => {
    const valueNok = num(values[i]);
    const twr = num(cps[i]);
    return ibDay(str(d)) && valueNok !== null
      ? [{ accountId, day: ibDay(str(d)), valueNok, ...(twr !== null ? { twr } : {}) }]
      : [];
  });
};

const withTotal = (snapshots: Snapshot[], total: number | null, accountId: string, day: string): Snapshot[] => {
  if (total === null || !day) return snapshots;
  const twr = snapshots.find((s) => s.day === day)?.twr;
  return [
    ...snapshots.filter((s) => s.day !== day),
    { accountId, day, valueNok: total, ...(twr !== undefined ? { twr } : {}) },
  ];
};

// What one row tells apart. Buys and sells use the price, so a statement's proceeds and the sync's net amount (which may hold the fee) still match.
const txnContent = (t: Txn) => {
  const r = (n: number, d: number) => String(Math.round(n * 10 ** d) / 10 ** d);
  const trade = t.type === 'buy' || t.type === 'sell';
  return [
    t.accountId,
    t.date,
    t.type,
    t.symbol || t.name,
    r(t.quantity, 6),
    trade ? r(t.price, 4) : r(t.amount, 2),
    t.currency,
  ].join('|');
};

const fnv = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
};

export const txnKey = (t: Txn): string => t.key || `h:${fnv(txnContent(t))}`;

export type FinanceImport = { account: Account; holdings: Holding[]; txns: Txn[]; snapshots?: Snapshot[] };
// left: why the holdings of a statement were left out, so that it never lowers the total.
export type LeftOut = 'synced' | 'lower' | 'no rate';
export type MergeResult = { data: FinanceData; added: number; holdings: number; skipped: number; left: LeftOut | null };

const isStatement = (imp: FinanceImport) => imp.account.source !== IB_SYNC && imp.account.source !== CLAUDE;
// Only the sync knows IB's contract id.
const isSynced = (h: Holding) => h.conid !== undefined;
const nokSum = (list: Holding[]) => list.reduce((s, h) => s + (h.valueNok ?? 0), 0);

// The sync's holdings of the same day stay. A newer day in a statement takes over, unless the total would drop because
// a currency has no rate, or below what was synced: such a statement can hold only a part.
const leftOut = (data: FinanceData, imp: FinanceImport): LeftOut | null => {
  const [first] = imp.holdings;
  if (!first || !isStatement(imp)) return null;
  const own = data.holdings.filter((h) => h.accountId === first.accountId);
  if (own.some((h) => h.day === first.day && isSynced(h))) return 'synced';
  const held = currentHoldings({ ...data, holdings: own });
  if (!held.length || first.day < held[0].day || nokSum(imp.holdings) >= nokSum(held)) return null;
  if (imp.holdings.some((h) => h.valueNok === null)) return 'no rate';
  return held.some(isSynced) ? 'lower' : null;
};

// Adds an import to the store without duplicates. A row is already there when its key is, or when one side has no IB id and the content matches
// (a sync after a statement upload). Holdings and snapshots for the same account and day replace the earlier ones, but for those of a statement that are left out.
export const mergeImport = (data: FinanceData, imp: FinanceImport, now: number): MergeResult => {
  const keys = new Set(data.txns.map((t) => t.key));
  const all = new Set(data.txns.map(txnContent));
  const hashed = new Set(data.txns.filter((t) => t.key.startsWith('h:')).map(txnContent));
  const txns = [...data.txns];
  let skipped = 0;
  for (const t of imp.txns) {
    const row = { ...t, key: txnKey(t) };
    const content = txnContent(row);
    if (keys.has(row.key) || (t.key ? hashed.has(content) : all.has(content))) {
      skipped++;
      continue;
    }
    keys.add(row.key);
    txns.push(row);
  }
  const id = imp.account.id;
  const left = leftOut(data, imp);
  const fresh = left ? [] : imp.holdings;
  const days = new Set(fresh.map((h) => `${h.accountId}|${h.day}`));
  const holdings = [...data.holdings.filter((h) => !days.has(`${h.accountId}|${h.day}`)), ...fresh];
  const snaps = imp.snapshots ?? [];
  const snapDays = new Set(snaps.map((s) => `${s.accountId}|${s.day}`));
  const snapshots = [...data.snapshots.filter((s) => !snapDays.has(`${s.accountId}|${s.day}`)), ...snaps];
  const old = data.accounts.find((a) => a.id === id);
  const account: Account = {
    ...imp.account,
    name: old && imp.account.name === id ? old.name : imp.account.name,
    updatedAt: now,
  };
  if (old?.lastError && imp.account.source !== 'IB sync') account.lastError = old.lastError;
  else delete account.lastError;
  const accounts = old ? data.accounts.map((a) => (a.id === id ? account : a)) : [...data.accounts, account];
  return {
    data: { accounts, holdings, txns, snapshots },
    added: txns.length - data.txns.length,
    holdings: fresh.length,
    skipped,
    left,
  };
};

export const wholeNok = (n: number): string =>
  `${String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+$)/g, ' ')} NOK`;

// What adding one statement did to the total, and why.
export const totalChange = (before: FinanceData, after: FinanceData, imp: FinanceImport, left: LeftOut | null) => {
  const day = imp.holdings[0]?.day ?? '';
  const same = 'Your total did not change';
  if (left === 'synced') return `${same}: the synced holdings of ${day} stay`;
  if (left === 'lower')
    return `${same}: the holdings of ${day} in the file are worth less than the synced ones, which stay`;
  const missing = imp.holdings.filter((h) => h.valueNok === null).map((h) => h.currency);
  const noRate = missing.length ? `no NOK rate for ${[...new Set(missing)].join(', ')} on ${day}` : '';
  if (left) return `${same}: ${noRate}, so the older holdings stay`;
  const by = Math.round(summary(after).totalNok - summary(before).totalNok);
  if (!by) return noRate ? `${same}: ${noRate}` : same;
  return `Your total went ${by > 0 ? 'up' : 'down'} by ${wholeNok(by)}: it now counts the holdings of ${day}${noRate && `, but there is ${noRate}`}`;
};

export type RowKind = 'transactions' | 'holdings';

// Rows the agent tool adds (add_transactions, set_holdings), one import per account with source 'Claude'. Fields: account, date, type, symbol or name,
// quantity, price, amount, fee, currency, nokRate; holdings take value (or price) and cost instead of type, amount and fee, and date defaults to day.
// A bad row refuses the whole call with the row number and the field it lacks.
export const cleanRows = (
  kind: RowKind,
  rows: unknown,
  day: string,
): { imports: FinanceImport[] } | { error: string } => {
  if (!Array.isArray(rows) || !rows.length) return { error: 'No rows given' };
  const byAccount = new Map<string, FinanceImport>();
  for (const [i, row] of rows.entries()) {
    const r = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
    const bad = (field: string) => ({ error: `Row ${i + 1}: missing or invalid ${field}` });
    const base = rowBase(r, kind, day);
    if (typeof base === 'string') return bad(base);
    const out = kind === 'transactions' ? rowTxn(r, base) : rowHolding(r, base);
    if (typeof out === 'string') return bad(out);
    const imp = byAccount.get(base.accountId) ?? {
      account: { id: base.accountId, name: base.accountId, baseCurrency: 'NOK', updatedAt: 0, source: CLAUDE },
      holdings: [],
      txns: [],
    };
    byAccount.set(base.accountId, imp);
    if ('type' in out) imp.txns.push(out);
    else imp.holdings.push(out);
  }
  return { imports: [...byAccount.values()] };
};

type RowBase = {
  accountId: string;
  date: string;
  symbol: string;
  name: string;
  currency: string;
  quantity: number;
  price: number;
  rate: number | null;
};

const blank = (v: unknown) => v === undefined || v === null || v === '';
const opt = (v: unknown) => (blank(v) ? 0 : num(v));

const rowBase = (r: Record<string, unknown>, kind: RowKind, day: string): RowBase | string => {
  const accountId = str(r.account);
  if (!accountId) return 'account';
  const date = r.date === undefined && kind === 'holdings' ? day : ibDay(str(r.date));
  if (!date) return 'date';
  const symbol = str(r.symbol);
  const name = str(r.name) || symbol;
  if (!name) return 'symbol or name';
  const currency = str(r.currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return 'currency';
  const quantity = opt(r.quantity);
  const price = opt(r.price);
  if (quantity === null) return 'quantity';
  if (price === null) return 'price';
  const rate = blank(r.nokRate) ? (currency === 'NOK' ? 1 : null) : num(r.nokRate);
  if (rate === null && !blank(r.nokRate)) return 'nokRate';
  return { accountId, date, symbol, name, currency, quantity, price, rate };
};

const rowTxn = (r: Record<string, unknown>, b: RowBase): Txn | string => {
  const type = str(r.type).toLowerCase() as TxnType;
  if (!TXN_TYPES.includes(type)) return 'type';
  const amount = r.amount === undefined || r.amount === '' ? null : num(r.amount);
  if (amount === null) return 'amount';
  const fee = opt(r.fee);
  if (fee === null) return 'fee';
  const { accountId, date, symbol, name, quantity, price, currency, rate } = b;
  return {
    key: '',
    accountId,
    date,
    type,
    symbol,
    name,
    quantity: Math.abs(quantity),
    price,
    amount,
    fee: Math.abs(fee),
    currency,
    amountNok: rate === null ? null : amount * rate,
    source: CLAUDE,
  };
};

const rowHolding = (r: Record<string, unknown>, b: RowBase): Holding | string => {
  const { accountId, date, symbol, name, quantity, price, currency, rate } = b;
  if (!quantity) return 'quantity';
  const valueLocal = r.value === undefined || r.value === '' ? (price ? price * quantity : null) : num(r.value);
  if (valueLocal === null) return 'value';
  const costLocal = opt(r.cost);
  if (costLocal === null) return 'cost';
  return {
    accountId,
    symbol: symbol || name,
    name,
    currency,
    quantity,
    costLocal,
    valueLocal,
    valueNok: rate === null ? null : valueLocal * rate,
    day: date,
  };
};

const currentHoldings = (data: FinanceData): Holding[] => {
  const last = new Map<string, string>();
  for (const h of data.holdings) if ((last.get(h.accountId) ?? '') < h.day) last.set(h.accountId, h.day);
  return data.holdings.filter((h) => last.get(h.accountId) === h.day);
};

// For a held symbol with no buy in the transactions: the earliest synced transaction date (the holding's day when there are none),
// since the IB sync reaches back only about 13 months and older buys are missing. Null when not held or a buy is there.
export const tradeGap = (data: FinanceData, symbol: string): string | null => {
  const held = currentHoldings(data).find((h) => h.symbol === symbol && h.quantity);
  if (!held || data.txns.some((t) => t.type === 'buy' && t.symbol === symbol)) return null;
  // biome-ignore lint/complexity/useMathMinMax: compares ISO day strings; Math.min/max would return NaN
  return data.txns.reduce((min, t) => (t.date < min ? t.date : min), data.txns[0]?.date ?? held.day);
};

export type Share = { key: string; label: string; valueNok: number; share: number };
export type Summary = { totalNok: number; byAccount: Share[]; byCurrency: Share[]; missingNok: number; note: string };

export const summary = (data: FinanceData): Summary => {
  const held = currentHoldings(data);
  const valued = held.filter((h) => h.valueNok !== null);
  const totalNok = valued.reduce((s, h) => s + (h.valueNok as number), 0);
  const split = (keyOf: (h: Holding) => string, labelOf: (key: string) => string): Share[] => {
    const sums = new Map<string, number>();
    for (const h of valued) sums.set(keyOf(h), (sums.get(keyOf(h)) ?? 0) + (h.valueNok as number));
    return [...sums]
      .map(([key, valueNok]) => ({ key, label: labelOf(key), valueNok, share: totalNok ? valueNok / totalNok : 0 }))
      .sort((a, b) => b.valueNok - a.valueNok);
  };
  const names = new Map(data.accounts.map((a) => [a.id, a.name]));
  const missingNok = held.length - valued.length;
  return {
    totalNok,
    byAccount: split(
      (h) => h.accountId,
      (id) => names.get(id) ?? id,
    ),
    byCurrency: split(
      (h) => h.currency,
      (c) => c,
    ),
    missingNok,
    note: missingNok ? `${missingNok} holding${missingNok === 1 ? '' : 's'} without NOK value` : '',
  };
};

export const HOLDING_SORTS = ['value', 'gain', 'weight'] as const;
export type HoldingSort = (typeof HOLDING_SORTS)[number];

// NOK figures are null when the holding has no NOK value; cost converts at the holding's current NOK rate.
export type HoldingRow = {
  accountId: string;
  symbol: string;
  name: string;
  currency: string;
  quantity: number;
  valueLocal: number;
  costNok: number | null;
  valueNok: number | null;
  gainNok: number | null;
  gainPct: number | null;
  weight: number | null;
};

export const holdingRows = (data: FinanceData, sort: HoldingSort = 'value'): HoldingRow[] => {
  const { totalNok } = summary(data);
  const rows = currentHoldings(data).map((h): HoldingRow => {
    const rate = h.valueNok !== null && h.valueLocal ? h.valueNok / h.valueLocal : null;
    const costNok = rate === null ? null : h.costLocal * rate;
    const gainNok = costNok === null || h.valueNok === null || !h.costLocal ? null : h.valueNok - costNok;
    return {
      accountId: h.accountId,
      symbol: h.symbol,
      name: h.name,
      currency: h.currency,
      quantity: h.quantity,
      valueLocal: h.valueLocal,
      costNok,
      valueNok: h.valueNok,
      gainNok,
      gainPct: gainNok === null || !costNok ? null : (gainNok / Math.abs(costNok)) * 100,
      weight: h.valueNok === null || !totalNok ? null : h.valueNok / totalNok,
    };
  });
  const by = (r: HoldingRow) => (sort === 'gain' ? r.gainNok : r.valueNok);
  return rows.sort((a, b) => (by(b) ?? -Infinity) - (by(a) ?? -Infinity) || a.name.localeCompare(b.name));
};

export const IB_NOT_CONNECTED = 'IB connector not connected';

const STALE_MS = 3 * 86_400_000;

// "Updated 2 h ago" for an account, stale when the last update is over 3 days old.
export const staleness = (account: Pick<Account, 'updatedAt'>, now: number): { text: string; stale: boolean } => {
  if (!account.updatedAt) return { text: 'Never updated', stale: true };
  const min = Math.max(0, Math.floor((now - account.updatedAt) / 60_000));
  const ago =
    min < 1
      ? 'just now'
      : min < 60
        ? `${min} min ago`
        : min < 1440
          ? `${Math.floor(min / 60)} h ago`
          : `${Math.floor(min / 1440)} d ago`;
  return { text: `Updated ${ago}`, stale: now - account.updatedAt > STALE_MS };
};

export type TxnFilter = { account?: string; type?: TxnType | ''; text?: string; from?: string; to?: string };

// Transactions matching every set filter field, newest first. text matches symbol or name, case-insensitive; from and to are inclusive YYYY-MM-DD.
export const filterTxns = (txns: Txn[], f: TxnFilter = {}): Txn[] => {
  const text = (f.text ?? '').trim().toLowerCase();
  return txns
    .filter(
      (t) =>
        (!f.account || t.accountId === f.account) &&
        (!f.type || t.type === f.type) &&
        (!f.from || t.date >= f.from) &&
        (!f.to || t.date <= f.to),
    )
    .filter((t) => !text || t.symbol.toLowerCase().includes(text) || t.name.toLowerCase().includes(text))
    .sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
};

const nokRate = (t: Txn): number | null =>
  t.currency === 'NOK' ? 1 : t.amountNok !== null && t.amount ? t.amountNok / t.amount : null;

export type YearTotals = { year: string; dividendsNok: number; taxNok: number; feesNok: number; interestNok: number };
export type InstrumentDividends = {
  symbol: string;
  name: string;
  dividendsNok: number;
  count: number;
  lastDate: string;
};
export type DividendsAndFees = {
  years: YearTotals[];
  byInstrument: InstrumentDividends[];
  missingNok: number;
  note: string;
};

export const dividendsAndFees = (data: FinanceData): DividendsAndFees => {
  const years = new Map<string, YearTotals>();
  const inst = new Map<string, InstrumentDividends>();
  let missingNok = 0;
  for (const t of data.txns) {
    const counts = t.type === 'dividend' || t.type === 'tax' || t.type === 'fee' || t.type === 'interest' || t.fee > 0;
    if (!counts) continue;
    const rate = nokRate(t);
    if (rate === null) {
      missingNok++;
      continue;
    }
    const year = t.date.slice(0, 4);
    const y = years.get(year) ?? { year, dividendsNok: 0, taxNok: 0, feesNok: 0, interestNok: 0 };
    years.set(year, y);
    const nok = t.amount * rate;
    if (t.type === 'dividend') {
      y.dividendsNok += nok;
      const k = t.symbol || t.name;
      const d = inst.get(k) ?? { symbol: t.symbol, name: t.name, dividendsNok: 0, count: 0, lastDate: '' };
      inst.set(k, {
        ...d,
        dividendsNok: d.dividendsNok + nok,
        count: d.count + 1,
        // biome-ignore lint/complexity/useMathMinMax: compares ISO day strings; Math.min/max would return NaN
        lastDate: t.date > d.lastDate ? t.date : d.lastDate,
      });
    } else if (t.type === 'interest') y.interestNok += nok;
    else if (t.type === 'tax') y.taxNok -= nok;
    else if (t.type === 'fee') y.feesNok -= nok;
    y.feesNok += t.fee * rate;
  }
  return {
    years: [...years.values()].sort((a, b) => b.year.localeCompare(a.year)),
    byInstrument: [...inst.values()].sort((a, b) => b.dividendsNok - a.dividendsNok || a.name.localeCompare(b.name)),
    missingNok,
    note: missingNok ? `${missingNok} row${missingNok === 1 ? '' : 's'} without NOK value` : '',
  };
};

export const SERIES_RANGES = ['1M', '1Y', 'All'] as const;
export type SeriesRange = (typeof SERIES_RANGES)[number];
export type SeriesPoint = { day: string; valueNok: number };
const RANGE_DAYS: Record<SeriesRange, number> = { '1M': 30, '1Y': 365, All: 0 };

const minusDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export const valueSeries = (snapshots: Snapshot[], range: SeriesRange, today: string): SeriesPoint[] => {
  const from = RANGE_DAYS[range] ? minusDays(today, RANGE_DAYS[range]) : '';
  const days = [...new Set(snapshots.map((s) => s.day))].sort();
  if (from && days.length && days[0] < from && !days.includes(from)) days.push(from);
  days.sort();
  const sorted = [...snapshots].sort((a, b) => a.day.localeCompare(b.day));
  const latest = new Map<string, number>();
  const points: SeriesPoint[] = [];
  let i = 0;
  for (const day of days) {
    for (; i < sorted.length && sorted[i].day <= day; i++) latest.set(sorted[i].accountId, sorted[i].valueNok);
    if (day >= from && day <= today) points.push({ day, valueNok: [...latest.values()].reduce((a, b) => a + b, 0) });
  }
  return points;
};

const nok = (n: number) => `${Math.round(n)} NOK`;
const pct = (share: number) => `${Math.round(share * 100)}%`;
const qty = (n: number) => String(Math.round(n * 10_000) / 10_000);

// One holding as a text line: account, instrument, quantity, NOK value with weight, cost and gain.
export const holdingLine = (r: HoldingRow): string => {
  const head = `- ${r.accountId} ${r.symbol || r.name}${r.symbol && r.name ? ` ${r.name}` : ''}: ${qty(r.quantity)}`;
  if (r.valueNok === null) return `${head}, ${qty(r.valueLocal)} ${r.currency} (no NOK value)`;
  const gain =
    r.gainNok === null ? '' : `, gain ${nok(r.gainNok)}${r.gainPct === null ? '' : ` (${Math.round(r.gainPct)}%)`}`;
  return `${head}, ${nok(r.valueNok)} (${pct(r.weight ?? 0)}), ${r.currency}${r.costNok === null ? '' : `, cost ${nok(r.costNok)}`}${gain}`;
};

export const txnLine = (t: Txn): string => {
  const what = [t.symbol, t.name].filter(Boolean).join(' ');
  const trade = t.quantity ? ` ${qty(t.quantity)}${t.price ? ` @ ${qty(t.price)}` : ''}` : '';
  const amountNok = t.currency !== 'NOK' && t.amountNok !== null ? ` (${nok(t.amountNok)})` : '';
  const fee = t.fee ? `, fee ${qty(t.fee)} ${t.currency}` : '';
  return `- ${t.date} ${t.accountId} ${t.type}${what ? ` ${what}` : ''}${trade}: ${qty(t.amount)} ${t.currency}${amountNok}${fee}`;
};

export const financeText = (data: FinanceData, now: number): string => {
  if (!data.accounts.length) return 'No finance data yet.';
  const s = summary(data);
  const share = new Map(s.byAccount.map((a) => [a.key, a]));
  const lines = [`Total: ${nok(s.totalNok)}${s.note ? ` (${s.note})` : ''}`, 'Accounts:'];
  for (const a of data.accounts) {
    const v = share.get(a.id);
    const name = a.name === a.id ? a.id : `${a.name} [${a.id}]`;
    const err = a.lastError ? `; last sync failed: ${a.lastError.message}` : '';
    lines.push(
      `- ${name}: ${v ? `${nok(v.valueNok)}, ${pct(v.share)}` : 'no holdings'}; ${staleness(a, now).text} from ${a.source}${err}`,
    );
  }
  if (s.byCurrency.length)
    lines.push(`By currency: ${s.byCurrency.map((c) => `${c.label} ${nok(c.valueNok)} ${pct(c.share)}`).join(', ')}`);
  const rows = holdingRows(data);
  if (rows.length) {
    lines.push('Holdings:');
    for (const r of rows) lines.push(holdingLine(r));
  }
  const df = dividendsAndFees(data);
  if (df.years.length) {
    lines.push(`Dividends and fees per year${df.note ? ` (${df.note})` : ''}:`);
    for (const y of df.years)
      lines.push(
        `- ${y.year}: dividends ${nok(y.dividendsNok)}, tax ${nok(y.taxNok)}, fees ${nok(y.feesNok)}, interest ${nok(y.interestNok)}`,
      );
  }
  if (data.txns.length) {
    const dates = data.txns.map((t) => t.date).sort();
    lines.push(`Transactions: ${data.txns.length}, ${dates[0]} to ${dates[dates.length - 1]}`);
  }
  return lines.join('\n');
};

// The Ask Claude prompt with the portfolio hidden: a read of world markets with no holdings, values or trades.
export const MARKETS_ASK = [
  "Give me a short read of world markets today. Check with mcp__agentview__finance (action markets), the IB connector's research tools and web search rather than guess.",
  '1. What moved: the regions, indexes and biggest companies with the largest moves, and why.',
  '2. Macro: what rates, oil, gold, bitcoin, the dollar and VIX say about risk.',
  '3. What to watch next: earnings, central banks and data due this week.',
  'Leave my portfolio out: do not look up or mention my holdings, values or trades.',
  'Do not place, draft or change any order, alert or watchlist.',
];

// The Ask Claude prompt: research on the holdings, with the data appended. Mekk never trades, so the prompt leaves every order to the user.
// Hidden, it is the markets prompt with nothing personal.
export const financeAsk = (data: FinanceData, now: number, hidden = false): string =>
  hidden
    ? MARKETS_ASK.join('\n')
    : [
        "Research my portfolio and give me a short, practical read. Check with the IB connector's research tools and web search rather than guess, and use mcp__agentview__finance for my holdings and transactions.",
        '1. Concentration: the largest positions and accounts, and how much of the total the top five hold.',
        '2. Currency exposure: the split per currency and what it means for an investor who spends NOK.',
        '3. Fees: what I paid per year in commissions and fees, and where they could be lower.',
        '4. Dividend history per year and per instrument, and dividends coming up on what I hold.',
        '5. Earnings and news on the largest positions: upcoming earnings dates and recent news that matters.',
        'If history is missing (old dividends, fees or trades), say which IB activity statement to upload, or add rows you can read with mcp__agentview__finance.',
        'Do not place, draft or change any order, alert or watchlist; leave every trade decision to me.',
        '',
        financeText(data, now),
      ].join('\n');

// The value line's color for the selected period: a gain is ok, a loss err, no change accent.
export type LineTone = 'ok' | 'err' | 'accent';
export const lineTone = (change: number): LineTone => (change > 0 ? 'ok' : change < 0 ? 'err' : 'accent');
