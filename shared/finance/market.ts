import {
  holdingRows,
  ibToolLists,
  summary,
  type FinanceData,
  type HoldingRow,
  type Share,
  type SeriesPoint,
  type SeriesRange,
  type Snapshot,
  type Txn,
} from './finance';

// The IB connector tools the market queries may call; every other tool of the server is disallowed.
export const MARKET_TOOLS = [
  'search_contracts',
  'get_price_snapshot',
  'get_price_history',
  'get_option_parameters',
  'get_option_data',
  'get_earnings_insight',
  'search_earnings_insights',
  'search_futures',
  'get_company_themes',
  'get_company_connections',
  'get_pa_allocation',
  'get_pa_performance_all_periods',
  'get_account_summary',
  'get_account_balances',
  'get_account_positions',
  'get_account_trades',
  'get_account_orders',
] as const;

export const MARKET_TOOL_LISTS = ibToolLists(MARKET_TOOLS);

export type WatchSource = 'holding' | 'user';
export type WatchEntry = {
  symbol: string;
  name: string;
  conid: number | null;
  exchange: string;
  secType: string;
  currency: string;
  added: string;
  source: WatchSource;
};
export type Quote = {
  symbol: string;
  last: number | null;
  at: number;
  dayAbs: number | null;
  dayPct: number | null;
  ytdPct: number | null;
  high52: number | null;
  low52: number | null;
  divYield: number | null;
  hv: number | null;
  iv: number | null;
};
export type Bar = { day: string; close: number };
export type EarningsKind = 'preview' | 'recap';
export type Earnings = {
  symbol: string;
  nextDate: string | null;
  kind: EarningsKind | null;
  summary: string;
  at: string | null;
  checkedAt: number;
};
export type OptionSide = {
  bid: number | null;
  ask: number | null;
  iv: number | null;
  delta: number | null;
  theta: number | null;
  breakEven: number | null;
};
export type OptionSnap = {
  symbol: string;
  expiry: string;
  strike: number;
  call: OptionSide;
  put: OptionSide;
  at: number;
};
export type Gauge = { symbol: string; last: number | null; dayAbs: number | null; at: number };
export type MarketSync = { lastRun: number; lastError?: { message: string; at: number } };
export type MarketData = {
  watchlist: WatchEntry[];
  quotes: Record<string, Quote>;
  gauges: Record<string, Gauge>;
  earnings: Record<string, Earnings>;
  options: Record<string, OptionSnap>;
  sync: MarketSync;
  indexConids?: Record<string, number>;
  sectors?: Sectors;
};
// IB's portfolio-level sector split (get_pa_allocation SECTOR long positions); weight is a fraction of the long NAV.
export type SectorRow = { name: string; weight: number };
export type Sectors = { items: SectorRow[]; at: number };

export const emptyMarket = (): MarketData => ({
  watchlist: [],
  quotes: {},
  gauges: {},
  earnings: {},
  options: {},
  sync: { lastRun: 0 },
});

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
// makes it non-removable, a missing contract id is filled in and a looked-up exchange and name replace a holding's raw ones.
export function mergeWatch(list: WatchEntry[], add: WatchEntry[]): WatchEntry[] {
  const out = list.map((e) => ({ ...e }));
  for (const a of add) {
    const old = out.find((e) => e.symbol === a.symbol);
    if (!old) out.push({ ...a });
    else {
      if (a.source === 'holding') old.source = 'holding';
      if (old.conid == null && a.conid != null)
        Object.assign(old, {
          conid: a.conid,
          exchange: a.exchange,
          secType: a.secType,
          currency: a.currency,
          name: old.name || a.name,
        });
      else if (old.conid === a.conid && !old.exchange && a.exchange)
        Object.assign(old, { exchange: a.exchange, name: a.name || old.name });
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
export type ParsedCalls = {
  quotes: Record<string, Quote>;
  gauges: Record<string, Gauge>;
  bars: Record<string, Bar[]>;
  earnings: Record<string, Earnings>;
  options: Record<string, OptionSnap>;
  sectors?: Sectors;
};
export type Expiration = { id: string; date: string; trading_class?: string; regular: boolean };
export type ChainRow = { strike: string; call_contract_id?: number; put_contract_id?: number };

// biome-ignore lint/suspicious/noExplicitAny: IB tool results; every field read is checked with num() or typeof before it is kept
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
    symbol,
    last: num(s.last?.price),
    at: ts == null ? now : ts * 1000,
    dayAbs: num(s.change?.change),
    dayPct: num(s.change?.change_pct),
    ytdPct: num(s['year-to-date-change']?.change_pct),
    high52: num(s['misc-statistics']?.high_52w),
    low52: num(s['misc-statistics']?.low_52w),
    divYield: num(s['dividend-yield']?.yield_pct),
    hv: pct(s['historical-vol']?.annual_pct),
    iv: ivu?.is_valid === false ? null : pct(ivu?.annual_iv),
  };
}

// A later call fills the numbers an earlier one lacked, such as a dividend yield asked in its own batch.
function addQuote(out: Record<string, Quote>, q: Quote) {
  const old = out[q.symbol];
  if (!old) {
    out[q.symbol] = q;
    return;
  }
  for (const [k, v] of Object.entries(q)) if (v != null && k !== 'at') (old as Obj)[k] = v;
  if (q.last != null) old.at = q.at;
}

const dayOf = (iso: unknown): string | null =>
  typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null;
const dashDate = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

// The regular monthly expiry nearest to 91 days after today (YYYY-MM-DD); the earlier one on a tie.
export function pickExpiry(expirations: Expiration[], today: string): Expiration | null {
  let best: Expiration | null = null;
  let gap = Infinity;
  for (const e of expirations) {
    if (!e.regular || !/^\d{8}$/.test(e.date)) continue;
    const g = Math.abs(daysBetween(today, dashDate(e.date)) - 91);
    if (g < gap || (g === gap && best && e.date < best.date)) {
      best = e;
      gap = g;
    }
  }
  return best;
}

// The chain row whose strike is nearest the last price; the first one on a tie.
export function pickStrike<T extends { strike: string }>(chain: T[], last: number | null): T | null {
  if (last == null) return chain[0] ?? null;
  let best: T | null = null;
  for (const r of chain)
    if (!best || Math.abs(Number(r.strike) - last) < Math.abs(Number(best.strike) - last)) best = r;
  return best;
}

// Call: strike + mid, put: strike - mid; missing without both bid and ask.
export function breakEven(kind: 'call' | 'put', strike: number, bid: number | null, ask: number | null): number | null {
  if (bid == null || ask == null) return null;
  const mid = (bid + ask) / 2;
  return Math.round((kind === 'call' ? strike + mid : strike - mid) * 1e6) / 1e6;
}

// Full-day exchange holidays, as New York and Frankfurt dates.
export const NYSE_HOLIDAYS = new Set([
  '2026-01-01',
  '2026-01-19',
  '2026-02-16',
  '2026-04-03',
  '2026-05-25',
  '2026-06-19',
  '2026-07-03',
  '2026-09-07',
  '2026-11-26',
  '2026-12-25',
  '2027-01-01',
  '2027-01-18',
  '2027-02-15',
  '2027-03-26',
  '2027-05-31',
  '2027-06-18',
  '2027-07-05',
  '2027-09-06',
  '2027-11-25',
  '2027-12-24',
]);
export const EUREX_HOLIDAYS = new Set([
  '2026-01-01',
  '2026-04-03',
  '2026-04-06',
  '2026-05-01',
  '2026-12-24',
  '2026-12-25',
  '2026-12-31',
  '2027-01-01',
  '2027-03-26',
  '2027-03-29',
  '2027-12-24',
  '2027-12-31',
]);
// Full-day closures of Oslo Børs, Japan Exchange Group and the HKEX securities market, as Oslo, Tokyo and Hong Kong dates.
export const OSLO_HOLIDAYS = new Set([
  '2026-01-01',
  '2026-04-02',
  '2026-04-03',
  '2026-04-06',
  '2026-05-01',
  '2026-05-14',
  '2026-05-25',
  '2026-12-24',
  '2026-12-25',
  '2026-12-31',
  '2027-01-01',
  '2027-03-25',
  '2027-03-26',
  '2027-03-29',
  '2027-05-06',
  '2027-05-17',
  '2027-12-24',
  '2027-12-31',
]);
export const JPX_HOLIDAYS = new Set([
  '2026-01-01',
  '2026-01-02',
  '2026-01-12',
  '2026-02-11',
  '2026-02-23',
  '2026-03-20',
  '2026-04-29',
  '2026-05-04',
  '2026-05-05',
  '2026-05-06',
  '2026-07-20',
  '2026-08-11',
  '2026-09-21',
  '2026-09-22',
  '2026-09-23',
  '2026-10-12',
  '2026-11-03',
  '2026-11-23',
  '2026-12-31',
  '2027-01-01',
  '2027-01-11',
  '2027-02-11',
  '2027-02-23',
  '2027-03-22',
  '2027-04-29',
  '2027-05-03',
  '2027-05-04',
  '2027-05-05',
  '2027-07-19',
  '2027-08-11',
  '2027-09-20',
  '2027-09-23',
  '2027-10-11',
  '2027-11-03',
  '2027-11-23',
  '2027-12-31',
]);
export const HKEX_HOLIDAYS = new Set([
  '2026-01-01',
  '2026-02-17',
  '2026-02-18',
  '2026-02-19',
  '2026-04-03',
  '2026-04-06',
  '2026-04-07',
  '2026-05-01',
  '2026-05-25',
  '2026-06-19',
  '2026-07-01',
  '2026-10-01',
  '2026-10-19',
  '2026-12-25',
  '2027-01-01',
  '2027-02-08',
  '2027-02-09',
  '2027-03-26',
  '2027-03-29',
  '2027-04-05',
  '2027-05-13',
  '2027-06-09',
  '2027-07-01',
  '2027-09-16',
  '2027-10-01',
  '2027-10-08',
  '2027-12-27',
]);

// NYSE half days, closing at 13:00 New York time.
export const NYSE_EARLY_CLOSES = new Set(['2026-11-27', '2026-12-24', '2027-11-26']);

export function zoneTime(at: number, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { weekday: p.weekday, day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

export type QuoteSession = 'open' | 'after hours' | 'closed';

// Where a time falls in a market's day: in the session, after the close on a trading day, or outside any trading day or before the open.
function sessionState(
  at: number,
  timeZone: string,
  holidays: Set<string>,
  open: number,
  close: number,
  earlyCloses = new Set<string>(),
): QuoteSession {
  const t = zoneTime(at, timeZone);
  if (t.weekday === 'Sat' || t.weekday === 'Sun' || holidays.has(t.day) || t.min < open) return 'closed';
  return t.min < (earlyCloses.has(t.day) ? 780 : close) ? 'open' : 'after hours';
}

const sessionOpen = (
  at: number,
  timeZone: string,
  holidays: Set<string>,
  open: number,
  close: number,
  earlyCloses = new Set<string>(),
): boolean => sessionState(at, timeZone, holidays, open, close, earlyCloses) === 'open';

// US regular session, Mon-Fri 9:30-16:00 New York time (13:00 on half days), NYSE holidays closed.
export const usMarketOpen = (at: number): boolean =>
  sessionOpen(at, 'America/New_York', NYSE_HOLIDAYS, 570, 960, NYSE_EARLY_CLOSES);

const tradingDate = (at: number, timeZone: string, holidays: Set<string>): boolean => {
  const t = zoneTime(at, timeZone);
  return t.weekday !== 'Sat' && t.weekday !== 'Sun' && !holidays.has(t.day);
};

// Whether New York or Frankfurt has a session on the day `at` falls in.
export const tradingDay = (at: number): boolean =>
  tradingDate(at, 'America/New_York', NYSE_HOLIDAYS) || tradingDate(at, 'Europe/Berlin', EUREX_HOLIDAYS);

export const usEarlyClose = (at: number): boolean => NYSE_EARLY_CLOSES.has(zoneTime(at, 'America/New_York').day);

export type OptionMarket = 'eurex' | 'us';

// A EUR listing trades its options on Eurex (NVD on IBIS), everything else on a US exchange.
export const optionMarket = (entry: { currency: string }): OptionMarket => (entry.currency === 'EUR' ? 'eurex' : 'us');

// Eurex regular session, Mon-Fri 9:00-17:30 Frankfurt time, Eurex holidays closed.
export const eurexOpen = (at: number): boolean => sessionOpen(at, 'Europe/Berlin', EUREX_HOLIDAYS, 540, 1050);

// The session a quote's time falls in, by the listing's market, so a price after the close can be marked.
export const quoteSession = (quote: { at: number }, entry: { currency: string }): QuoteSession =>
  optionMarket(entry) === 'eurex'
    ? sessionState(quote.at, 'Europe/Berlin', EUREX_HOLIDAYS, 540, 1050)
    : sessionState(quote.at, 'America/New_York', NYSE_HOLIDAYS, 570, 960, NYSE_EARLY_CLOSES);

// The newest quote time on the watchlist and its listing's session, so intraday prices can be told from the last close.
export function quotesAsOf(
  market: Pick<MarketData, 'watchlist' | 'quotes'>,
): { at: number; session: QuoteSession } | null {
  let best: { at: number; session: QuoteSession } | null = null;
  for (const e of market.watchlist) {
    const at = market.quotes[e.symbol]?.at;
    if (at && (!best || at > best.at)) best = { at, session: quoteSession({ at }, e) };
  }
  return best;
}

export const ivClosedNote = (market: OptionMarket) =>
  `IB gives implied volatility only while the ${market === 'eurex' ? 'Eurex' : 'US'} market is open`;

// Explains a snapshot with no IV on either side that was taken outside its market's session.
export const ivNote = (
  s: { call: { iv: number | null }; put: { iv: number | null }; at: number },
  market: OptionMarket = 'us',
): string | null =>
  s.call.iv == null && s.put.iv == null && !(market === 'eurex' ? eurexOpen(s.at) : usMarketOpen(s.at))
    ? ivClosedNote(market)
    : null;

function optionSide(kind: 'call' | 'put', strike: number, s: Obj | undefined): OptionSide {
  const ba = s?.['bid-ask'];
  const g = s?.['option-greeks'];
  const iv = s?.['option-midpoint-iv'];
  const bid = num(ba?.bid);
  const ask = num(ba?.ask);
  return {
    bid,
    ask,
    iv: iv?.isValid === true ? pct(iv.annualIv) : null,
    delta: num(g?.delta),
    theta: num(g?.theta),
    breakEven: breakEven(kind, strike, bid, ask),
  };
}

// Newest reporting date first, a recap before a preview of the same date.
const insightRank = (r: Obj) => `${r.reporting_date ?? ''}${r.type === 'recap' ? 1 : 0}`;

function insightSummary(r: Obj): string {
  const parts = [r.key_metrics, r.guidance_update].filter((t) => typeof t === 'string' && t.trim());
  return parts.length ? parts.join('\n').trim() : typeof r.title === 'string' ? r.title : '';
}

type Collected = {
  quotes: Record<string, Quote>;
  bars: Record<string, Bar[]>;
  snaps: Map<number, Obj>;
  chains: { symbol: string; expiry: string; rows: ChainRow[] }[];
  searched: Set<string>;
  rows: Record<string, Obj[]>;
  insights: Record<string, Obj>;
  sectors?: Sectors;
};
type ToolParser = (acc: Collected, res: Obj, input: Obj, conids: Record<number, string>, now: number) => void;

const parseSnapshot: ToolParser = (acc, res, input, conids, now) => {
  const entries: [unknown, Obj][] = Array.isArray(input.contract_id_exs)
    ? Object.entries(res).map(([key, s]) => [Number(key.split('@')[0]), s as Obj])
    : [[input.contract_id, res]];
  for (const [conid, s] of entries) {
    if (!s || typeof s !== 'object') continue;
    acc.snaps.set(Number(conid), s);
    const symbol = conids[Number(conid)];
    if (symbol) addQuote(acc.quotes, snapQuote(symbol, s, now));
  }
};

const parseHistory: ToolParser = (acc, res, input, conids) => {
  const symbol = conids[Number(input.contract_id)];
  if (!symbol || !Array.isArray(res.time) || !Array.isArray(res.close)) return;
  const fresh: Bar[] = [];
  res.time.forEach((t: unknown, i: number) => {
    const close = num(res.close[i]);
    if (typeof t === 'string' && close != null) fresh.push({ day: new Date(t).toISOString().slice(0, 10), close });
  });
  acc.bars[symbol] = mergeBars(acc.bars[symbol] ?? [], fresh);
};

const parseChain: ToolParser = (acc, res, input, conids) => {
  const id = typeof input.expiration_id === 'string' ? input.expiration_id : '';
  const symbol = conids[Number(id.split('@')[0])];
  const date = id.split('/')[3] ?? '';
  if (symbol && /^\d{8}$/.test(date) && Array.isArray(res.contracts))
    acc.chains.push({ symbol, expiry: dashDate(date), rows: res.contracts });
};

const parseInsightSearch: ToolParser = (acc, res, input, conids) => {
  for (const id of Array.isArray(input.contract_ids) ? input.contract_ids : [])
    if (conids[Number(id)]) acc.searched.add(conids[Number(id)]);
  for (const r of Array.isArray(res.insights) ? res.insights : []) {
    const symbol = conids[Number(r?.contract_id)];
    if (symbol) {
      acc.rows[symbol] ??= [];
      acc.rows[symbol].push(r);
    }
  }
};

const parseInsight: ToolParser = (acc, res, _input, conids) => {
  const symbol = conids[Number(res.contract_id)];
  if (symbol && (!acc.insights[symbol] || insightRank(res) > insightRank(acc.insights[symbol])))
    acc.insights[symbol] = res;
};

const parseAllocation: ToolParser = (acc, res, _input, _conids, now) => {
  const items = res.allocations?.SECTOR?.long_positions?.items;
  if (!Array.isArray(items)) return;
  const rows = items
    .map((i: Obj) => ({ name: typeof i?.name === 'string' ? i.name : '', weight: num(i?.weight) }))
    .filter((r): r is SectorRow => !!r.name && r.weight != null && r.weight > 0);
  acc.sectors = { items: rows, at: now };
};

const TOOL_PARSERS = new Map<string, ToolParser>(
  Object.entries({
    get_price_snapshot: parseSnapshot,
    get_price_history: parseHistory,
    get_option_data: parseChain,
    search_earnings_insights: parseInsightSearch,
    get_earnings_insight: parseInsight,
    get_pa_allocation: parseAllocation,
  }),
);

function earningsOf(acc: Collected, now: number): Record<string, Earnings> {
  const today = new Date(now).toISOString().slice(0, 10);
  const earnings: Record<string, Earnings> = {};
  for (const symbol of new Set([...acc.searched, ...Object.keys(acc.rows), ...Object.keys(acc.insights)])) {
    const list = acc.rows[symbol] ?? [];
    const next =
      list
        .filter((r) => r.type === 'preview' && (dayOf(r.reporting_date) ?? '') >= today)
        .map((r) => dayOf(r.reporting_date) ?? '')
        .sort()[0] ?? null;
    const latest = [acc.insights[symbol], ...list]
      .filter(Boolean)
      .sort((a, b) => insightRank(b).localeCompare(insightRank(a)))[0];
    earnings[symbol] = {
      symbol,
      nextDate: next,
      kind: latest?.type === 'recap' || latest?.type === 'preview' ? latest.type : null,
      summary: latest ? insightSummary(latest) : '',
      at: latest ? dayOf(latest.reporting_date) : null,
      checkedAt: now,
    };
  }
  return earnings;
}

function optionsOf(acc: Collected, now: number): Record<string, OptionSnap> {
  const options: Record<string, OptionSnap> = {};
  for (const { symbol, expiry, rows: chain } of acc.chains) {
    const priced = chain.filter(
      (r) => acc.snaps.has(Number(r.call_contract_id)) || acc.snaps.has(Number(r.put_contract_id)),
    );
    const row = pickStrike(priced, acc.quotes[symbol]?.last ?? null);
    if (!row) continue;
    const strike = Number(row.strike);
    options[symbol] = {
      symbol,
      expiry,
      strike,
      at: now,
      call: optionSide('call', strike, acc.snaps.get(Number(row.call_contract_id))),
      put: optionSide('put', strike, acc.snaps.get(Number(row.put_contract_id))),
    };
  }
  return options;
}

// Moves the gauge symbols out of quotes.
function takeGauges(quotes: Record<string, Quote>): Record<string, Gauge> {
  const gauges: Record<string, Gauge> = {};
  for (const [symbol, q] of Object.entries(quotes)) {
    if (!GAUGES.has(symbol)) continue;
    gauges[symbol] = { symbol, last: q.last, dayAbs: q.dayAbs, at: q.at };
    delete quotes[symbol];
  }
  return gauges;
}

// Reads quotes, gauges, daily closes, earnings and options from the connector's tool results; conids maps contract id
// to symbol. Hv and iv become percent like the day and year changes; an invalid iv is missing.
export function parseToolCalls(calls: ToolCall[], conids: Record<number, string>, now = Date.now()): ParsedCalls {
  const acc: Collected = {
    quotes: {},
    bars: {},
    snaps: new Map(),
    chains: [],
    searched: new Set(),
    rows: {},
    insights: {},
  };
  for (const c of calls) {
    const res = c.error ? null : json(c.result);
    if (!res) continue;
    TOOL_PARSERS.get(c.name.slice(c.name.lastIndexOf('__') + 2))?.(acc, res, (c.input ?? {}) as Obj, conids, now);
  }
  const earnings = earningsOf(acc, now);
  const options = optionsOf(acc, now);
  const gauges = takeGauges(acc.quotes);
  return {
    quotes: acc.quotes,
    gauges,
    bars: acc.bars,
    earnings,
    options,
    ...(acc.sectors ? { sectors: acc.sectors } : {}),
  };
}

const HISTORY_PERIODS: [number, string][] = [
  [7, 'ONE_WEEK'],
  [14, 'TWO_WEEKS'],
  [30, 'ONE_MONTH'],
  [91, 'THREE_MONTHS'],
  [182, 'SIX_MONTHS'],
  [365, 'ONE_YEAR'],
];

// The shortest get_price_history period covering the days since the last stored close; TWO_YEARS without one,
// null when nothing is missing.
export function historyPeriod(lastDay: string | null, today: string): string | null {
  if (!lastDay) return 'TWO_YEARS';
  const gap = daysBetween(lastDay, today);
  if (gap <= 0) return null;
  return HISTORY_PERIODS.find(([days]) => gap <= days)?.[1] ?? 'TWO_YEARS';
}

// Snapshot key for a contract: index contracts on their own exchange, everything else on SMART.
export const contractEx = (conid: number, secType: string, exchange: string) =>
  `${conid}@${secType === 'IND' ? exchange : 'SMART'}`;

export const QUOTE_FIELDS = [
  'last',
  'change',
  'year_to_date_change',
  'misc_statistics',
  'historical_vol',
  'implied_vol_underlying',
];
export type HistoryAsk = { conid: number; secType: string; exchange: string; period: string };
export type MarketBatch = { snapshots: string[]; histories: HistoryAsk[]; earnings: number[]; sectors?: boolean };

const READ_ONLY =
  'Use the Interactive Brokers tools. Only read; never place, draft or change an order, alert or watchlist.';
const DONE = 'Make no other calls. When the calls are done, answer with the single word done.';
const call = (tool: string, input: Record<string, unknown>) => `- ${tool} ${JSON.stringify(input)}`;

const EARNINGS_ROWS = 4;
const DIVIDEND_BATCH = 4;
const NO_EARNINGS = new Set(['SPY', 'QQQ']);

// Companies that report earnings: stocks, not ETFs (IB types SPY and QQQ as STK).
export const hasEarnings = (e: Pick<WatchEntry, 'symbol' | 'name' | 'secType'>) =>
  e.secType === 'STK' && !NO_EARNINGS.has(e.symbol) && !/\bETF\b/i.test(e.name);

const EARNINGS_EVERY = 7 * 86_400_000;
const QUARTER = 91 * 86_400_000;
const REPORT_DUE = 70 * 86_400_000;

// Whether a sync should search a stock's earnings: on every sync from day 70 to 91 of each quarter since its newest insight (a
// quarterly report is due, short quarters run about 78 days, and IB posts the preview only days before; a report IB never posted
// leaves the next quarter's window, not every sync), else weekly; a stock IB has no insights for stays weekly, ETFs never.
export function earningsDue(
  e: Pick<WatchEntry, 'symbol' | 'name' | 'secType'>,
  stored: Pick<Earnings, 'at' | 'checkedAt'> | undefined,
  now: number,
) {
  if (!hasEarnings(e)) return false;
  if (!stored || now - stored.checkedAt >= EARNINGS_EVERY) return true;
  return stored.at != null && (now - Date.parse(stored.at)) % QUARTER > REPORT_DUE;
}

// One market sync query: quote snapshots (dividend yields in their own calls of 4 stocks, IB leaves contracts empty in bigger ones),
// daily histories, earnings insights and, once per sync, IB's sector split. The server reads the tool results, so the reply is only "done".
export function marketPrompt(batch: MarketBatch): string {
  const lines = [READ_ONLY, 'Make exactly these calls with exactly these inputs, several at once where you can:'];
  if (batch.snapshots.length) {
    lines.push(call('get_price_snapshot', { contract_id_exs: batch.snapshots, market_data_names: QUOTE_FIELDS }));
    const stocks = batch.snapshots.filter((x) => x.endsWith('@SMART'));
    for (let i = 0; i < stocks.length; i += DIVIDEND_BATCH) {
      lines.push(
        call('get_price_snapshot', {
          contract_id_exs: stocks.slice(i, i + DIVIDEND_BATCH),
          market_data_names: ['dividend_yield'],
        }),
      );
    }
  }
  for (const h of batch.histories) {
    lines.push(
      call('get_price_history', {
        contract_id: h.conid,
        security_type: h.secType,
        ...(h.secType === 'IND' ? { exchange: h.exchange } : {}),
        step: 'ONE_DAY',
        period: h.period,
        outside_rth: false,
      }),
    );
  }
  // One search per company: the page size counts across all ids, so one company could fill a shared page.
  for (const id of batch.earnings)
    lines.push(call('search_earnings_insights', { contract_ids: [id], size: EARNINGS_ROWS }));
  if (batch.sectors) lines.push(call('get_pa_allocation', { type: 'SECTOR' }));
  if (batch.earnings.length)
    lines.push(
      'Then, for each search that returned insights, call get_earnings_insight with the id of its first (newest) insight.',
    );
  lines.push(DONE);
  return lines.join('\n');
}

// A quote-only refresh: one snapshot call with the quote fields, no dividends, history or earnings.
export const quotePrompt = (snapshots: string[]) =>
  [READ_ONLY, call('get_price_snapshot', { contract_id_exs: snapshots, market_data_names: QUOTE_FIELDS }), DONE].join(
    '\n',
  );

export function searchPrompt(q: string | string[]): string {
  return [READ_ONLY, ...[q].flat().map((x) => call('search_contracts', { query: x.trim() })), DONE].join('\n');
}

export type SearchRow = {
  underlying_contract_id?: number;
  exchange?: string;
  symbol?: string;
  description?: string;
  country_code?: string;
  sections?: { security_type?: string }[];
};
export type Contract = { conid: number; exchange: string; secType: string; name: string };

// search_contracts results by upper-cased query.
export function searchRows(calls: ToolCall[]): Record<string, SearchRow[]> {
  const out: Record<string, SearchRow[]> = {};
  for (const c of calls) {
    const q = (c.input as Obj | null)?.query;
    const res = c.error || !c.name.endsWith('search_contracts') || typeof q !== 'string' ? null : json(c.result);
    if (res && Array.isArray(res.results)) out[q.trim().toUpperCase()] = res.results;
  }
  return out;
}

// The row for an exact symbol: a US stock first, then any stock, then an index, then the first exact match.
export function pickContract(rows: SearchRow[], symbol: string): Contract | null {
  const exact = rows.filter(
    (r) => r.symbol?.toUpperCase() === symbol.toUpperCase() && num(r.underlying_contract_id) != null,
  );
  const has = (r: SearchRow, t: string) => !!r.sections?.some((x) => x.security_type === t);
  const r =
    exact.find((x) => has(x, 'STK') && x.country_code === 'US') ??
    exact.find((x) => has(x, 'STK')) ??
    exact.find((x) => has(x, 'IND')) ??
    exact[0];
  if (!r) return null;
  const { symbol: _, ...c } = rowContract(r);
  return c;
}

// The row with a known contract id (a holding's listing), else the best row for the symbol.
export function contractFor(rows: SearchRow[], symbol: string, conid: number | null): Contract | null {
  if (conid == null) return pickContract(rows, symbol);
  const r = rows.find((x) => x.underlying_contract_id === conid);
  if (!r) return null;
  const { symbol: _, ...c } = rowContract(r);
  return c;
}

// One search row as a contract: a stock when it has a STK section, else an index, else its first section's type.
export function rowContract(r: SearchRow): Contract & { symbol: string } {
  const has = (t: string) => !!r.sections?.some((x) => x.security_type === t);
  const secType = has('STK') ? 'STK' : has('IND') ? 'IND' : (r.sections?.[0]?.security_type ?? 'STK');
  return {
    symbol: r.symbol ?? '',
    // biome-ignore lint/style/noNonNullAssertion: every caller passes only rows with a numeric contract id
    conid: r.underlying_contract_id!,
    exchange: r.exchange ?? '',
    secType,
    name: r.description ?? '',
  };
}

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

// The options snapshot for one stock: the regular expiry nearest 91 days out, the strikes around the last price
// and a snapshot of the nearest strike's call and put together with the underlying's last price.
export function optionsPrompt(entry: WatchEntry, last: number | null, today: string): string {
  const conid = entry.conid;
  const under = contractEx(conid ?? 0, entry.secType, entry.exchange);
  const target = addDays(today, 91).replaceAll('-', '');
  const range =
    last == null
      ? `min_strike and max_strike 10% below and above the last price L. First get L with ${call('get_price_snapshot', { contract_id: conid, market_data_names: ['last'] }).slice(2)}`
      : `min_strike ${Math.floor(last * 0.9)} and max_strike ${Math.ceil(last * 1.1)}`;
  return [
    READ_ONLY,
    'Make these calls in order:',
    call('get_option_parameters', { underlying_contract_id: conid }),
    `- From its expirations take the one with regular true whose date is nearest ${target} (the earlier one on a tie). If there is none, stop.`,
    `- get_option_data with that expiration's id as expiration_id, ${range}.`,
    `- From its contracts take the row whose strike is nearest ${last ?? 'L'}, then call get_price_snapshot with contract_id_exs [that row's call_contract_id_ex, its put_contract_id_ex, "${under}"] and market_data_names ["bid_ask", "option_midpoint_iv", "option_greeks", "last"].`,
    DONE,
  ].join('\n');
}

export const STOCK_RANGES = ['1M', '6M', '1Y', '2Y', '5Y', '10Y'] as const;
export type StockRange = (typeof STOCK_RANGES)[number];
const STOCK_RANGE_DAYS: Record<StockRange, number> = {
  '1M': 30,
  '6M': 182,
  '1Y': 365,
  '2Y': 730,
  '5Y': 1826,
  '10Y': 3652,
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const rangeFrom = (range: StockRange, today: string) => addDays(today, -STOCK_RANGE_DAYS[range]);

export type PriceSeries = { points: Bar[]; changeAbs: number | null; changePct: number | null };

// The closes from the range start to today, oldest first, and the change from the first to the last close (percent to 2 decimals).
export function priceSeries(bars: Bar[], range: StockRange, today: string): PriceSeries {
  const from = rangeFrom(range, today);
  const points = bars.filter((b) => b.day >= from && b.day <= today).sort((a, b) => a.day.localeCompare(b.day));
  if (points.length < 2) return { points, changeAbs: null, changePct: null };
  const first = points[0].close;
  const last = points[points.length - 1].close;
  return { points, changeAbs: round2(last - first), changePct: first ? round2(((last - first) / first) * 100) : null };
}

// The stored closes plus the quote as a last point when it is from a trading day after the newest close, by the listing's market.
export function chartCloses(
  rows: Bar[],
  quote: { last: number | null; at: number } | null,
  entry: { currency: string },
): Bar[] {
  if (quote?.last == null || !quote.at || quoteSession(quote, entry) === 'closed') return rows;
  const day = zoneTime(quote.at, optionMarket(entry) === 'eurex' ? 'Europe/Berlin' : 'America/New_York').day;
  return rows.some((b) => b.day >= day) ? rows : [...rows, { day, close: quote.last }];
}

export type TradeMarker = { day: string; kind: 'buy' | 'sell'; quantity: number; price: number; accountId: string };

// My buys and sells of the symbol inside the range, oldest first; quantity is always positive.
export function tradeMarkers(txns: Txn[], symbol: string, range: StockRange, today: string): TradeMarker[] {
  const from = rangeFrom(range, today);
  return txns
    .filter((t) => (t.type === 'buy' || t.type === 'sell') && t.symbol === symbol && t.date >= from && t.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => ({
      day: t.date,
      kind: t.type as 'buy' | 'sell',
      quantity: Math.abs(t.quantity),
      price: t.price,
      accountId: t.accountId,
    }));
}

export type Position = { quantity: number; valueNok: number | null; gainNok: number | null; gainPct: number | null };
export type KeyNumbers = {
  last: number | null;
  at: number | null;
  dayAbs: number | null;
  dayPct: number | null;
  ytdPct: number | null;
  high52: number | null;
  low52: number | null;
  fromHighPct: number | null;
  fromLowPct: number | null;
  divYield: number | null;
  hv: number | null;
  iv: number | null;
  ivFromOptions: boolean;
  position: Position | null;
};

const sumOrNull = (xs: (number | null)[]) =>
  xs.some((x) => x === null) ? null : (xs as number[]).reduce((a, b) => a + b, 0);
const distance = (last: number | null, ref: number | null) =>
  last == null || !ref ? null : round2(((last - ref) / ref) * 100);

// The stock page's numbers: the quote with the distance from the 52-week high and low in percent,
// and my position summed over every account holding the symbol (null when not held). Without a quote IV
// (IB gives none for some listings, such as NVD) it is the mean of the stored options snapshot's call and put IV.
export function keyNumbers(
  symbol: string,
  q: Quote | null,
  rows: HoldingRow[],
  options: OptionSnap | null = null,
): KeyNumbers {
  const held = rows.filter((r) => r.symbol === symbol);
  const valueNok = sumOrNull(held.map((r) => r.valueNok));
  const gainNok = sumOrNull(held.map((r) => r.gainNok));
  const costNok = sumOrNull(held.map((r) => r.costNok));
  const sideIvs =
    options?.symbol === symbol ? [options.call.iv, options.put.iv].filter((x): x is number => x !== null) : [];
  const ivFromOptions = q?.iv == null && sideIvs.length > 0;
  return {
    last: q?.last ?? null,
    at: q?.at ?? null,
    dayAbs: q?.dayAbs ?? null,
    dayPct: q?.dayPct ?? null,
    ytdPct: q?.ytdPct ?? null,
    high52: q?.high52 ?? null,
    low52: q?.low52 ?? null,
    fromHighPct: distance(q?.last ?? null, q?.high52 ?? null),
    fromLowPct: distance(q?.last ?? null, q?.low52 ?? null),
    divYield: q?.divYield ?? null,
    hv: q?.hv ?? null,
    iv: ivFromOptions ? round2(sideIvs.reduce((a, b) => a + b, 0) / sideIvs.length) : (q?.iv ?? null),
    ivFromOptions,
    position: held.length
      ? {
          quantity: held.reduce((a, r) => a + r.quantity, 0),
          valueNok,
          gainNok,
          gainPct: gainNok === null || !costNok ? null : round2((gainNok / Math.abs(costNok)) * 100),
        }
      : null,
  };
}

export const WATCH_SORTS = ['symbol', 'price', 'day', 'ytd', 'fromHigh'] as const;
export type WatchSort = (typeof WATCH_SORTS)[number];
export type WatchRow = {
  symbol: string;
  name: string;
  source: WatchSource;
  last: number | null;
  dayAbs: number | null;
  dayPct: number | null;
  ytdPct: number | null;
  fromHighPct: number | null;
};

const WATCH_KEY: Record<Exclude<WatchSort, 'symbol'>, keyof WatchRow> = {
  price: 'last',
  day: 'dayPct',
  ytd: 'ytdPct',
  fromHigh: 'fromHighPct',
};

// The watchlist rows with their quote numbers; symbol sorts A-Z, the number sorts go highest first with missing numbers last.
export function watchRows(market: Pick<MarketData, 'watchlist' | 'quotes'>, sort: WatchSort): WatchRow[] {
  const rows = market.watchlist.map((e): WatchRow => {
    const q = market.quotes[e.symbol];
    return {
      symbol: e.symbol,
      name: e.name,
      source: e.source,
      last: q?.last ?? null,
      dayAbs: q?.dayAbs ?? null,
      dayPct: q?.dayPct ?? null,
      ytdPct: q?.ytdPct ?? null,
      fromHighPct: distance(q?.last ?? null, q?.high52 ?? null),
    };
  });
  const bySymbol = (a: WatchRow, b: WatchRow) => a.symbol.localeCompare(b.symbol);
  if (sort === 'symbol') return rows.sort(bySymbol);
  const key = WATCH_KEY[sort];
  return rows.sort((a, b) => {
    const x = a[key] as number | null;
    const y = b[key] as number | null;
    if (x === null || y === null) return x === y ? bySymbol(a, b) : x === null ? 1 : -1;
    return y - x || bySymbol(a, b);
  });
}

export const SPARK_DAYS = 91;
export type Sparkline = { closes: number[]; up: boolean | null };

// The last 3 months of closes, oldest first; up compares the last close with the first (null under 2 closes).
export function sparkline(bars: Bar[], today: string): Sparkline {
  const from = addDays(today, -SPARK_DAYS);
  const closes = bars
    .filter((b) => b.day >= from && b.day <= today)
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((b) => b.close);
  return { closes, up: closes.length < 2 ? null : closes[closes.length - 1] >= closes[0] };
}

export type Line = { key: string; points: Bar[] };
const SERIES_DAYS: Record<SeriesRange, number> = { '1M': 30, '1Y': 365, All: 0 };

// Each series inside the range, indexed to 100 on a common start day (the latest first day among the series, each one's
// value on or before it as base) and rounded to 2 decimals. Empty series stay empty and do not move the start.
export function rebased(series: Line[], range: SeriesRange, today: string): Line[] {
  const from = SERIES_DAYS[range] ? addDays(today, -SERIES_DAYS[range]) : '';
  const sorted = series.map((s) => ({
    key: s.key,
    points: s.points.filter((p) => p.day <= today).sort((a, b) => a.day.localeCompare(b.day)),
  }));
  const firsts = sorted.map((s) => s.points.find((p) => p.day >= from)?.day).filter((d): d is string => !!d);
  if (!firsts.length) return sorted.map((s) => ({ key: s.key, points: [] }));
  // biome-ignore lint/complexity/useMathMinMax: compares ISO day strings; Math.min/max would return NaN
  const start = firsts.reduce((a, b) => (a > b ? a : b));
  return sorted.map(({ key, points }) => {
    const base = points.filter((p) => p.day <= start).pop()?.close;
    if (!base) return { key, points: [] };
    const kept = points.filter((p) => p.day > start);
    return {
      key,
      points: [{ day: start, close: 100 }, ...kept.map((p) => ({ day: p.day, close: round2((p.close / base) * 100) }))],
    };
  });
}

export type PortfolioLine = { source: 'twr' | 'value'; points: Bar[] };

// The portfolio line for rebased: IB's time-weighted return (1 + twr, value-weighted over accounts on the same day) when twr
// points reach back to the range start and up to the last snapshot day, else the summed NOK value series.
export function portfolioLine(
  snapshots: Snapshot[],
  values: SeriesPoint[],
  range: SeriesRange,
  today: string,
): PortfolioLine {
  const from = SERIES_DAYS[range] ? addDays(today, -SERIES_DAYS[range]) : (values[0]?.day ?? '');
  const byDay = new Map<string, { w: number; v: number }>();
  for (const s of snapshots) {
    if (s.twr === undefined || s.day > today) continue;
    const d = byDay.get(s.day) ?? { w: 0, v: 0 };
    byDay.set(s.day, { w: d.w + s.valueNok, v: d.v + (1 + s.twr) * s.valueNok });
  }
  const twr = [...byDay]
    .filter(([, d]) => d.w > 0)
    .map(([day, d]) => ({ day, close: d.v / d.w }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const lastValue = values[values.length - 1]?.day;
  if (twr.length >= 2 && twr[0].day <= from && lastValue && twr[twr.length - 1].day >= lastValue)
    return { source: 'twr', points: twr };
  return { source: 'value', points: values.map((p) => ({ day: p.day, close: p.valueNok })) };
}

export type Drawdown = {
  currentPct: number | null;
  maxPct: number | null;
  peakDay: string | null;
  troughDay: string | null;
};

// The current drop from the series' peak and the largest peak-to-trough drop, as percent at most 0 (2 decimals); null under 2 points.
export function drawdown(series: SeriesPoint[]): Drawdown {
  if (series.length < 2) return { currentPct: null, maxPct: null, peakDay: null, troughDay: null };
  let peak = series[0];
  let max = { pct: 0, peakDay: null as string | null, troughDay: null as string | null };
  let current = 0;
  for (const p of series) {
    if (p.valueNok > peak.valueNok) peak = p;
    current = peak.valueNok > 0 ? ((p.valueNok - peak.valueNok) / peak.valueNok) * 100 : 0;
    if (current < max.pct) max = { pct: current, peakDay: peak.day, troughDay: p.day };
  }
  return {
    currentPct: round2(current) || 0,
    maxPct: round2(max.pct) || 0,
    peakDay: max.peakDay,
    troughDay: max.troughDay,
  };
}

// Holdings named by their watchlist entry (matched by conid, else symbol), since IB positions carry raw names like "NVD @IBIS"; unmatched keep theirs.
export function namedHoldings<T extends FinanceData>(data: T, watchlist: WatchEntry[]): T {
  const byConid = new Map(watchlist.filter((e) => e.conid !== null && e.name).map((e) => [e.conid, e.name]));
  const bySymbol = new Map(watchlist.filter((e) => e.name).map((e) => [e.symbol, e.name]));
  const holdings = data.holdings.map((h) => {
    const name = (h.conid ? byConid.get(h.conid) : undefined) ?? bySymbol.get(h.symbol);
    return name ? { ...h, name } : h;
  });
  return { ...data, holdings };
}

export type GainBar = { symbol: string; name: string; gainNok: number };

// NOK gain per instrument summed over accounts, highest first (ties by symbol); holdings without a known gain are left out.
export function gainBars(data: FinanceData): GainBar[] {
  const bars = new Map<string, GainBar>();
  for (const r of holdingRows(data)) {
    if (r.gainNok === null) continue;
    const b = bars.get(r.symbol);
    bars.set(r.symbol, { symbol: r.symbol, name: b?.name || r.name, gainNok: (b?.gainNok ?? 0) + r.gainNok });
  }
  return [...bars.values()]
    .map((b) => ({ ...b, gainNok: round2(b.gainNok) }))
    .sort((a, b) => b.gainNok - a.gainNok || a.symbol.localeCompare(b.symbol));
}

// Current holdings' NOK value split by IB's sector weights (Cash included), largest first; one "Unknown" share without them.
export function sectorShares(data: FinanceData, market: Pick<MarketData, 'sectors'>): Share[] {
  const { totalNok } = summary(data);
  const items = market.sectors?.items ?? [];
  const sum = items.reduce((s, i) => s + i.weight, 0);
  if (!totalNok) return [];
  if (!sum) return [{ key: 'Unknown', label: 'Unknown', valueNok: round2(totalNok), share: 1 }];
  return items
    .map((i) => ({
      key: i.name,
      label: i.name,
      valueNok: round2((totalNok * i.weight) / sum),
      share: Math.round((i.weight / sum) * 10000) / 10000,
    }))
    .sort((a, b) => b.valueNok - a.valueNok || a.key.localeCompare(b.key));
}

export type RealisedRow = { symbol: string; name: string; gainNok: number };
export type Realised = { totalNok: number; rows: RealisedRow[]; skipped: number };

// Gain on sells against the running average NOK cost per account and symbol (fees count as cost), oldest trade first.
// Sells without a NOK amount or without earlier buys are skipped and counted; rows are per symbol, highest gain first.
export function realisedGain(txns: Txn[]): Realised {
  const pos = new Map<string, { qty: number; cost: number }>();
  const gains = new Map<string, RealisedRow>();
  let skipped = 0;
  const trades = txns
    .filter((t) => t.type === 'buy' || t.type === 'sell')
    .sort((a, b) => a.date.localeCompare(b.date) || (a.type === 'buy' ? -1 : 1));
  for (const t of trades) {
    const key = `${t.accountId}\u0000${t.symbol}`;
    const p = pos.get(key) ?? { qty: 0, cost: 0 };
    const qty = Math.abs(t.quantity);
    const rate = t.amountNok !== null && t.amount ? t.amountNok / t.amount : null;
    const feeNok = rate === null ? 0 : t.fee * Math.abs(rate);
    if (t.type === 'buy') {
      if (t.amountNok === null) {
        pos.delete(key);
        continue;
      }
      pos.set(key, { qty: p.qty + qty, cost: p.cost + Math.abs(t.amountNok) + feeNok });
      continue;
    }
    if (t.amountNok === null || p.qty <= 0 || qty > p.qty + 1e-9) {
      skipped++;
      pos.set(key, { qty: Math.max(0, p.qty - qty), cost: p.qty > qty ? p.cost * (1 - qty / p.qty) : 0 });
      continue;
    }
    const costOut = (p.cost / p.qty) * qty;
    pos.set(key, { qty: p.qty - qty, cost: p.cost - costOut });
    const g = gains.get(t.symbol);
    gains.set(t.symbol, {
      symbol: t.symbol,
      name: g?.name || t.name,
      gainNok: (g?.gainNok ?? 0) + Math.abs(t.amountNok) - feeNok - costOut,
    });
  }
  const rows = [...gains.values()]
    .map((r) => ({ ...r, gainNok: round2(r.gainNok) }))
    .sort((a, b) => b.gainNok - a.gainNok || a.symbol.localeCompare(b.symbol));
  return { totalNok: round2(rows.reduce((s, r) => s + r.gainNok, 0)), rows, skipped };
}

export const TAX_NOTE = 'Estimate: 22% × 1.72 on unrealised gain, ignoring ASK and shielding deduction';
export type TaxEstimate = { gainsNok: number; lossesNok: number; netNok: number; taxNok: number; note: string };

// Tax on the net unrealised gain of the holding rows (gains minus losses, at least 0) at TAX_RATE; rows without a gain are ignored.
export function taxEstimate(rows: Pick<HoldingRow, 'gainNok'>[]): TaxEstimate {
  const known = rows.map((r) => r.gainNok).filter((g): g is number => g !== null);
  const gainsNok = round2(known.filter((g) => g > 0).reduce((s, g) => s + g, 0));
  const lossesNok = round2(known.filter((g) => g < 0).reduce((s, g) => s + g, 0));
  const netNok = Math.max(0, round2(gainsNok + lossesNok));
  return { gainsNok, lossesNok, netNok, taxNok: round2(netNok * TAX_RATE), note: TAX_NOTE };
}

export const STRESS_NOTE = 'Stress: short end above 3M';
export type VixPoint = {
  symbol: string;
  label: string;
  last: number | null;
  prev: number | null;
  dayAbs: number | null;
};
export type VixTerm = { points: VixPoint[]; stress: boolean; at: number | null };

// The VIX curve short end first: today's level (the gauge, else the latest close) and the previous close
// (level minus the day change, else the close before). Stress when VIX9D or VIX is above VIX3M.
export function vixTerm(gauges: Record<string, Gauge>, history: Record<string, Bar[]>): VixTerm {
  const points = VIX_SYMBOLS.map(({ symbol, label }) => {
    const g = gauges[symbol];
    const closes = [...(history[symbol] ?? [])].sort((a, b) => a.day.localeCompare(b.day));
    let last = g?.last ?? null;
    let prev: number | null = null;
    if (last !== null) prev = g.dayAbs !== null ? round2(last - g.dayAbs) : null;
    else if (closes.length) {
      last = closes[closes.length - 1].close;
      prev = closes.length > 1 ? closes[closes.length - 2].close : null;
    }
    return { symbol, label, last, prev, dayAbs: last !== null && prev !== null ? round2(last - prev) : null };
  });
  const level = (s: string) => points.find((p) => p.symbol === s)?.last ?? null;
  const m3 = level('VIX3M');
  const stress = m3 !== null && ['VIX9D', 'VIX'].some((s) => (level(s) ?? -Infinity) > m3);
  const times = VIX_SYMBOLS.map((v) => gauges[v.symbol]?.at).filter((t): t is number => t != null);
  return { points, stress, at: times.length ? Math.max(...times) : null };
}

export const fix2 = (n: number) => n.toFixed(2);
export const signed = (n: number) => (n >= 0 ? '+' : '') + fix2(n);
const qty = (n: number) => (Number.isInteger(n) ? String(n) : String(round2(n)));

const fix3 = (n: number) => n.toFixed(3);
export const iso = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const price = (n: number | null) => (n === null ? 'n/a' : fix2(n));

function quoteNumbers(k: KeyNumbers): string[] {
  const nums: string[] = [];
  if (k.last !== null)
    nums.push(
      `last ${fix2(k.last)}` +
        (k.dayAbs !== null && k.dayPct !== null ? ` (day ${signed(k.dayAbs)}, ${signed(k.dayPct)}%)` : ''),
    );
  if (k.ytdPct !== null) nums.push(`YTD ${signed(k.ytdPct)}%`);
  if (k.high52 !== null)
    nums.push(`52-week high ${fix2(k.high52)}${k.fromHighPct !== null ? ` (${signed(k.fromHighPct)}%)` : ''}`);
  if (k.low52 !== null)
    nums.push(`52-week low ${fix2(k.low52)}${k.fromLowPct !== null ? ` (${signed(k.fromLowPct)}%)` : ''}`);
  if (k.divYield !== null) nums.push(`dividend yield ${fix2(k.divYield)}%`);
  if (k.hv !== null) nums.push(`historical volatility ${fix2(k.hv)}%`);
  if (k.iv !== null) nums.push(`implied volatility ${fix2(k.iv)}%${k.ivFromOptions ? ' (from options)' : ''}`);
  return nums;
}

function positionParts(p: Position): string {
  const parts = [`${qty(p.quantity)} shares`];
  if (p.valueNok !== null) parts.push(`value ${fix2(p.valueNok)} NOK`);
  if (p.gainNok !== null)
    parts.push(`gain ${signed(p.gainNok)} NOK${p.gainPct !== null ? ` (${signed(p.gainPct)}%)` : ''}`);
  return parts.join(', ');
}

const sentence = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`);

// The stored options snapshot in one line: expiry, strike, both sides and the IV note, with the snapshot time in UTC.
// The Android app builds the same text.
export function optionsLine(o: OptionSnap, market: OptionMarket): string {
  const side = (s: OptionSide) =>
    [
      `bid ${price(s.bid)}`,
      `ask ${price(s.ask)}`,
      `IV ${s.iv === null ? 'n/a' : `${fix2(s.iv)}%`}`,
      `delta ${s.delta === null ? 'n/a' : fix3(s.delta)}`,
      `theta ${s.theta === null ? 'n/a' : fix3(s.theta)}`,
      `break-even ${price(s.breakEven)}`,
    ].join(', ');
  const note = ivNote(o, market);
  return (
    `Options as of ${iso(o.at)}, expiry ${o.expiry}, strike ${fix2(o.strike)}: call ${side(o.call)}; put ${side(o.put)}.` +
    (note ? ` ${note}.` : '')
  );
}

// The Ask Claude prompt for a stock page: its numbers, my position and trades in it (oldest first, left out when hidden), the earnings insight and the options snapshot.
// The Android app builds the same text.
export function stockAsk(
  entry: Pick<WatchEntry, 'symbol' | 'name'> & { currency?: string },
  k: KeyNumbers,
  txns: Txn[],
  earnings: Earnings | null,
  options: OptionSnap | null = null,
  hidden = false,
): string {
  const title = entry.name ? `${entry.symbol} (${entry.name})` : entry.symbol;
  const nums = quoteNumbers(k);
  const lines = [`Tell me about ${title}.`, nums.length ? `Numbers: ${nums.join(', ')}.` : 'No quote yet.'];
  if (!hidden) lines.push(k.position ? `My position: ${positionParts(k.position)}.` : 'I do not hold it.');
  const trades = hidden
    ? []
    : txns
        .filter((t) => (t.type === 'buy' || t.type === 'sell') && t.symbol === entry.symbol)
        .sort((a, b) => a.date.localeCompare(b.date));
  if (trades.length)
    lines.push(
      `My trades: ${trades.map((t) => `${t.date} ${t.type} ${qty(Math.abs(t.quantity))} at ${fix2(t.price)} ${t.currency}`).join('; ')}.`,
    );
  if (earnings && (earnings.nextDate || earnings.summary)) {
    const e: string[] = [];
    if (earnings.nextDate) e.push(`next report ${earnings.nextDate}`);
    if (earnings.summary)
      e.push(`latest ${earnings.kind ?? 'insight'}${earnings.at ? ` ${earnings.at}` : ''}: ${earnings.summary}`);
    lines.push(sentence(`Earnings: ${e.join('; ')}`));
  } else lines.push('No earnings insight.');
  if (options) lines.push(optionsLine(options, optionMarket({ currency: entry.currency ?? '' })));
  lines.push('What matters for this stock now, and what should I watch?');
  return lines.join('\n');
}

// The finance tool's stock action: name and listing, key numbers, my position, the newest earnings insight and the options snapshot (UTC).
export function stockText(
  entry: WatchEntry,
  k: KeyNumbers,
  earnings: Earnings | null,
  options: OptionSnap | null,
): string {
  const lines = [
    `${entry.symbol}${entry.name ? ` ${entry.name}` : ''} (${entry.secType} on ${entry.exchange}, ${entry.currency}, ${entry.source})`,
  ];
  const nums = quoteNumbers(k);
  const after = k.at && quoteSession({ at: k.at }, entry) === 'after hours' ? ' (after hours)' : '';
  lines.push(nums.length ? `Quote${k.at ? ` at ${iso(k.at)}${after}` : ''}: ${nums.join(', ')}.` : 'No quote yet.');
  lines.push(k.position ? `Position: ${positionParts(k.position)}.` : 'Not held.');
  if (!hasEarnings(entry)) lines.push('No earnings: an ETF.');
  else if (earnings?.summary) {
    lines.push(
      sentence(
        `Latest earnings ${earnings.kind ?? 'insight'}${earnings.at ? ` ${earnings.at}` : ''}: ${earnings.summary}`,
      ),
    );
    if (earnings.nextDate) lines.push(`Next report: ${earnings.nextDate}.`);
  } else if (earnings)
    lines.push(
      `IB has no earnings insights for this company${earnings.nextDate ? `; next report ${earnings.nextDate}` : ''}.`,
    );
  else lines.push('Earnings not checked yet.');
  lines.push(options ? optionsLine(options, optionMarket(entry)) : 'No options snapshot.');
  return lines.join('\n');
}

const quoteLine = (q: Pick<Quote, 'last' | 'dayAbs' | 'dayPct' | 'ytdPct'> | null | undefined) => {
  if (!q || q.last === null) return 'no quote';
  const parts = [fix2(q.last)];
  if (q.dayAbs !== null) parts.push(`day ${signed(q.dayAbs)}${q.dayPct !== null ? ` (${signed(q.dayPct)}%)` : ''}`);
  if (q.ytdPct !== null) parts.push(`YTD ${signed(q.ytdPct)}%`);
  return parts.join(', ');
};

export const INDEX_SYMBOLS = ['SPY', 'QQQ'] as const;

// The finance tool's market action: the VIX curve with the stress note, SPY and QQQ, and the market sync state (UTC).
export function marketText(
  market: Pick<MarketData, 'gauges' | 'quotes' | 'sync'>,
  history: Record<string, Bar[]>,
): string {
  const t = vixTerm(market.gauges, history);
  const vix = t.points.map(
    (p) => `${p.label} ${p.symbol} ${price(p.last)}${p.dayAbs !== null ? ` (${signed(p.dayAbs)})` : ''}`,
  );
  const lines = [`VIX term structure${t.at !== null ? ` at ${iso(t.at)}` : ''}: ${vix.join(', ')}`];
  lines.push(t.stress ? `${STRESS_NOTE}.` : 'No stress: short end at or below 3M.');
  for (const s of INDEX_SYMBOLS) lines.push(`${s}: ${quoteLine(market.quotes[s])}`);
  const { lastRun, lastError } = market.sync;
  lines.push(lastRun ? `Last market sync: ${iso(lastRun)}` : 'Market not synced yet');
  if (lastError) lines.push(`Last error at ${iso(lastError.at)}: ${lastError.message}`);
  return lines.join('\n');
}

// The finance tool's watchlist action: one line per row with its quote numbers.
export function watchText(rows: WatchRow[]): string {
  if (!rows.length) return 'The watchlist is empty.';
  const line = (r: WatchRow) => {
    const title = r.name ? `${r.symbol} ${r.name}` : r.symbol;
    const high = r.fromHighPct !== null ? `, ${signed(r.fromHighPct)}% from 52-week high` : '';
    return `- ${title} (${r.source}): ${quoteLine(r)}${r.last !== null ? high : ''}`;
  };
  return [`${rows.length} symbol${rows.length === 1 ? '' : 's'}:`, ...rows.map(line)].join('\n');
}

export const MAX_HISTORY_ROWS = 600;

// The finance tool's history action: daily closes oldest first, from and to inclusive, at most the newest 600.
export function historyText(symbol: string, bars: Bar[], from?: string, to?: string): string {
  const rows = bars
    .filter((b) => (!from || b.day >= from) && (!to || b.day <= to))
    .sort((a, b) => a.day.localeCompare(b.day));
  if (!rows.length) return `No closes for ${symbol}${from || to ? ' in that range' : ''}.`;
  const shown = rows.slice(-MAX_HISTORY_ROWS);
  const count = shown.length < rows.length ? `newest ${shown.length} of ${rows.length}` : `${rows.length}`;
  return [
    `${symbol}: ${count} daily closes, ${shown[0].day} to ${shown[shown.length - 1].day}:`,
    ...shown.map((b) => `${b.day} ${fix2(b.close)}`),
  ].join('\n');
}
