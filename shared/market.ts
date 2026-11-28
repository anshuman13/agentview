import { ibToolLists } from './finance';

// The IB connector tools the market queries may call; every other tool of the server is disallowed.
export const MARKET_TOOLS = [
  'search_contracts', 'get_price_snapshot', 'get_price_history', 'get_option_parameters', 'get_option_data', 'get_earnings_insight',
  'search_earnings_insights', 'get_company_themes', 'get_company_connections', 'get_pa_allocation', 'get_pa_performance_all_periods',
  'get_account_summary', 'get_account_balances', 'get_account_positions', 'get_account_trades', 'get_account_orders',
] as const;

export const MARKET_TOOL_LISTS = ibToolLists(MARKET_TOOLS);

export type WatchSource = 'holding' | 'user';
export type WatchEntry = { symbol: string; name: string; conid: number | null; exchange: string; secType: string; currency: string; added: string; source: WatchSource };
export type Quote = {
  symbol: string; last: number | null; at: number; dayAbs: number | null; dayPct: number | null; ytdPct: number | null;
  high52: number | null; low52: number | null; divYield: number | null; hv: number | null; iv: number | null;
};
export type Bar = { day: string; close: number };
export type EarningsKind = 'preview' | 'recap';
export type Earnings = { symbol: string; nextDate: string | null; kind: EarningsKind | null; summary: string; at: string | null; checkedAt: number };
export type OptionSide = { bid: number | null; ask: number | null; iv: number | null; delta: number | null; theta: number | null; breakEven: number | null };
export type OptionSnap = { symbol: string; expiry: string; strike: number; call: OptionSide; put: OptionSide; at: number };
export type Gauge = { symbol: string; last: number | null; dayAbs: number | null; at: number };
export type MarketSync = { lastRun: number; lastError?: { message: string; at: number } };
export type MarketData = {
  watchlist: WatchEntry[]; quotes: Record<string, Quote>; gauges: Record<string, Gauge>;
  earnings: Record<string, Earnings>; options: Record<string, OptionSnap>; sync: MarketSync;
};

export const emptyMarket = (): MarketData => ({ watchlist: [], quotes: {}, gauges: {}, earnings: {}, options: {}, sync: { lastRun: 0 } });

// Added to the watchlist on first start; their contract ids are resolved by search_contracts.
export const WATCH_SEED = ['GOOGL', 'NVDA', 'MU', 'AMAT', 'ADBE', 'ECO', 'ASML', 'NVO', 'SPY', 'QQQ'] as const;

// CBOE index contracts for the VIX term structure, short end first; conid null is resolved by search.
export const VIX_SYMBOLS: readonly { symbol: string; label: string; conid: number | null }[] = [
  { symbol: 'VIX9D', label: '9D', conid: 322592334 },
  { symbol: 'VIX', label: '30D', conid: 13455763 },
  { symbol: 'VIX3M', label: '3M', conid: 47511905 },
  { symbol: 'VIX6M', label: '6M', conid: null },
];

// Norwegian tax on share gains: 22% grossed up by 1.72.
export const TAX_RATE = 0.22 * 1.72;

// Adds entries whose symbol is not on the list; an existing entry keeps its fields, except that a holding
// makes it non-removable and a missing contract id is filled in.
export function mergeWatch(list: WatchEntry[], add: WatchEntry[]): WatchEntry[] {
  const out = list.map((e) => ({ ...e }));
  for (const a of add) {
    const old = out.find((e) => e.symbol === a.symbol);
    if (!old) out.push({ ...a });
    else {
      if (a.source === 'holding') old.source = 'holding';
      if (old.conid == null && a.conid != null) Object.assign(old, { conid: a.conid, exchange: a.exchange, secType: a.secType, currency: a.currency });
    }
  }
  return out;
}

// Daily closes sorted by day, one per day; a fresh close replaces a stored one for the same day.
export function mergeBars(old: Bar[], fresh: Bar[]): Bar[] {
  const byDay = new Map(old.map((b) => [b.day, b.close]));
  for (const b of fresh) byDay.set(b.day, b.close);
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, close]) => ({ day, close }));
}

export type ToolCall = { name: string; input: unknown; result: string; error?: boolean };
export type ParsedCalls = { quotes: Record<string, Quote>; gauges: Record<string, Gauge>; bars: Record<string, Bar[]> };

type Obj = Record<string, any>;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pct = (v: unknown): number | null => (num(v) == null ? null : Math.round((v as number) * 10000) / 100);
const GAUGES = new Set(VIX_SYMBOLS.map((v) => v.symbol));

function json(text: string): Obj | null {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

function snapQuote(symbol: string, s: Obj, now: number): Quote {
  const ts = num(s.last?.ts);
  const ivu = s['implied-vol-underlying'];
  return {
    symbol, last: num(s.last?.price), at: ts == null ? now : ts * 1000,
    dayAbs: num(s.change?.change), dayPct: num(s.change?.change_pct), ytdPct: num(s['year-to-date-change']?.change_pct),
    high52: num(s['misc-statistics']?.high_52w), low52: num(s['misc-statistics']?.low_52w), divYield: num(s['dividend-yield']?.yield_pct),
    hv: pct(s['historical-vol']?.annual_pct), iv: ivu?.is_valid === false ? null : pct(ivu?.annual_iv),
  };
}

// A later call fills the numbers an earlier one lacked, such as a dividend yield asked in its own batch.
function addQuote(out: Record<string, Quote>, q: Quote) {
  const old = out[q.symbol];
  if (!old) { out[q.symbol] = q; return; }
  for (const [k, v] of Object.entries(q)) if (v != null && k !== 'at') (old as Obj)[k] = v;
  if (q.last != null) old.at = q.at;
}

// Reads quotes, gauges and daily closes from the connector's tool results; conids maps contract id to symbol.
// Hv and iv become percent like the day and year changes; an invalid iv is missing.
export function parseToolCalls(calls: ToolCall[], conids: Record<number, string>, now = Date.now()): ParsedCalls {
  const quotes: Record<string, Quote> = {};
  const bars: Record<string, Bar[]> = {};
  for (const c of calls) {
    const res = c.error ? null : json(c.result);
    const input = (c.input ?? {}) as Obj;
    if (!res) continue;
    const tool = c.name.slice(c.name.lastIndexOf('__') + 2);
    if (tool === 'get_price_snapshot') {
      const snaps: [unknown, Obj][] = Array.isArray(input.contract_id_exs)
        ? Object.entries(res).map(([key, s]) => [Number(key.split('@')[0]), s as Obj])
        : [[input.contract_id, res]];
      for (const [conid, s] of snaps) {
        const symbol = conids[Number(conid)];
        if (symbol && s && typeof s === 'object') addQuote(quotes, snapQuote(symbol, s, now));
      }
    } else if (tool === 'get_price_history') {
      const symbol = conids[Number(input.contract_id)];
      if (!symbol || !Array.isArray(res.time) || !Array.isArray(res.close)) continue;
      const fresh: Bar[] = [];
      res.time.forEach((t: unknown, i: number) => {
        const close = num(res.close[i]);
        if (typeof t === 'string' && close != null) fresh.push({ day: new Date(t).toISOString().slice(0, 10), close });
      });
      bars[symbol] = mergeBars(bars[symbol] ?? [], fresh);
    }
  }
  const gauges: Record<string, Gauge> = {};
  for (const [symbol, q] of Object.entries(quotes)) {
    if (!GAUGES.has(symbol)) continue;
    gauges[symbol] = { symbol, last: q.last, dayAbs: q.dayAbs, at: q.at };
    delete quotes[symbol];
  }
  return { quotes, gauges, bars };
}
