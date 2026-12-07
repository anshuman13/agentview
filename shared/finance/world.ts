// The world markets universe: indexes by region, the biggest companies, macro and US sector ETFs.
// Contract ids and exchanges come from the recording in fixtures/ib-connector.json (29 Nov 2026); a null conid is resolved by search.
import { MARKETS_ASK } from './finance';
import {
  addDays,
  type Bar,
  type Quote,
  type WatchEntry,
  EUREX_HOLIDAYS,
  fix2,
  iso,
  signed,
  HKEX_HOLIDAYS,
  JPX_HOLIDAYS,
  NYSE_EARLY_CLOSES,
  NYSE_HOLIDAYS,
  OSLO_HOLIDAYS,
  type Sparkline,
  sparkline,
  zoneTime,
} from './market';

export type WorldKind = 'index' | 'stock' | 'etf' | 'fx' | 'rate' | 'commodity' | 'crypto';
export type RegionId = 'asia' | 'europe' | 'americas';
export type Section = 'US' | 'Europe' | 'Nordics' | 'Asia' | 'Other';

export type WorldEntry = {
  key: string;
  name: string;
  region: RegionId;
  country: string;
  kind: WorldKind;
  symbol: string;
  secType: string;
  // Listing exchange (part of the key); `quote` is where IB gives prices and history for it.
  exchange: string;
  quote: string;
  currency: string;
  conid: number | null;
  proxy?: string;
  section?: Section;
  // Multiply IB's price by this to show it (TNX is quoted as yield x10).
  scale?: number;
  shares?: number;
  sharesAsOf?: string;
};

export type Venue = { name: string; zone: string; holidays: Set<string> };
// A sync region runs `delay` minutes after `close` (minutes past midnight in `zone`) on any day one of its venues trades.
export type Region = {
  id: RegionId;
  name: string;
  zone: string;
  close: number;
  delay: number;
  venues: Venue[];
  earlyCloses?: Set<string>;
  earlyClose?: number;
};

export const REGIONS: readonly Region[] = [
  {
    id: 'asia',
    name: 'Asia',
    zone: 'Asia/Kolkata',
    close: 930,
    delay: 30,
    venues: [
      { name: 'JPX', zone: 'Asia/Tokyo', holidays: JPX_HOLIDAYS },
      { name: 'HKEX', zone: 'Asia/Hong_Kong', holidays: HKEX_HOLIDAYS },
    ],
  },
  {
    id: 'europe',
    name: 'Europe and Nordics',
    zone: 'Europe/Berlin',
    close: 1050,
    delay: 30,
    venues: [
      { name: 'Eurex', zone: 'Europe/Berlin', holidays: EUREX_HOLIDAYS },
      { name: 'Oslo Børs', zone: 'Europe/Oslo', holidays: OSLO_HOLIDAYS },
    ],
  },
  {
    id: 'americas',
    name: 'Americas',
    zone: 'America/New_York',
    close: 960,
    delay: 30,
    earlyCloses: NYSE_EARLY_CLOSES,
    earlyClose: 780,
    venues: [{ name: 'NYSE', zone: 'America/New_York', holidays: NYSE_HOLIDAYS }],
  },
];

// A US stock or ETF keeps its symbol (one history file with the watchlist); everything else is SYMBOL.EXCHANGE.
export const instrumentKey = (symbol: string, exchange: string, secType: string, currency: string): string =>
  secType === 'STK' && currency === 'USD' ? symbol : `${symbol}.${exchange}`;

type Row = Omit<WorldEntry, 'key' | 'quote'> & { quote?: string };
const entry = (r: Row): WorldEntry => ({
  ...r,
  key: instrumentKey(r.symbol, r.exchange, r.secType, r.currency),
  quote: r.quote ?? (r.secType === 'IND' ? r.exchange : 'SMART'),
});

const index = (
  section: Section,
  region: RegionId,
  country: string,
  name: string,
  symbol: string,
  exchange: string,
  currency: string,
  conid: number | null,
  proxy?: string,
) => entry({ name, region, country, kind: 'index', symbol, secType: 'IND', exchange, currency, conid, proxy, section });
const etf = (
  region: RegionId,
  country: string,
  name: string,
  symbol: string,
  exchange: string,
  currency: string,
  conid: number | null,
  section?: Section,
) => entry({ name, region, country, kind: 'etf', symbol, secType: 'STK', exchange, currency, conid, section });

export const WORLD_INDEXES: readonly WorldEntry[] = [
  index('US', 'americas', 'US', 'S&P 500', 'SPX', 'CBOE', 'USD', 416904),
  index('US', 'americas', 'US', 'Nasdaq 100', 'NDX', 'NASDAQ', 'USD', 416843),
  index('US', 'americas', 'US', 'Dow Jones', 'INDU', 'CME', 'USD', 1935181),
  index('US', 'americas', 'US', 'Russell 2000', 'RUT', 'RUSSELL', 'USD', 416888),
  index('Europe', 'europe', 'EU', 'Stoxx 600', 'SXXP', 'STOXX', 'EUR', null, 'EXSA.IBIS'),
  index('Europe', 'europe', 'DE', 'DAX', 'DAX', 'EUREX', 'EUR', 825711, 'EWG'),
  index('Europe', 'europe', 'FR', 'CAC 40', 'CAC40', 'MONEP', 'EUR', 946200, 'EWQ'),
  index('Europe', 'europe', 'GB', 'FTSE 100', 'UKX', 'FTSE', 'GBP', null, 'EWU'),
  index('Nordics', 'europe', 'NO', 'OBX', 'OBX', 'OSE', 'NOK', 11055503, 'ENOR'),
  index('Nordics', 'europe', 'NO', 'OSEBX', 'OSEBX', 'OSE', 'NOK', 424450933, 'ENOR'),
  index('Nordics', 'europe', 'SE', 'OMXS30', 'OMXS30', 'OMS', 'SEK', 1328293, 'EWD'),
  index('Nordics', 'europe', 'DK', 'OMXC25', 'OMXC25', 'OMXC', 'DKK', null, 'EDEN'),
  index('Nordics', 'europe', 'FI', 'OMXH25', 'OMXH25', 'OMXH', 'EUR', null, 'EFNL'),
  index('Asia', 'asia', 'JP', 'Nikkei 225', 'N225', 'OSE.JPN', 'JPY', 14087999, 'EWJ'),
  index('Asia', 'asia', 'HK', 'Hang Seng', 'HSI', 'HKFE', 'HKD', 1328298, 'EWH'),
  index('Asia', 'asia', 'CN', 'CSI 300', 'CSI300', 'SSE', 'CNH', null, 'ASHR'),
  index('Asia', 'asia', 'KR', 'KOSPI 200', 'K200', 'KSE', 'KRW', 17370939, 'EWY'),
  index('Asia', 'asia', 'TW', 'Taiex', 'TAIEX', 'TWSE', 'TWD', null, 'EWT'),
  index('Asia', 'asia', 'IN', 'Nifty 50', 'NIFTY50', 'NSE', 'INR', 51497778, 'INDA'),
  index('Other', 'americas', 'BR', 'Bovespa', 'IBOV', 'BOVESPA', 'BRL', null, 'EWZ'),
  etf('americas', 'World', 'MSCI World', 'URTH', 'ARCA', 'USD', 100223106, 'Other'),
  etf('americas', 'World', 'MSCI ACWI', 'ACWI', 'NASDAQ', 'USD', null, 'Other'),
];

// ETFs quoted in place of an index IB has no data for, keyed by the index's `proxy`.
export const PROXY_ETFS: readonly WorldEntry[] = [
  etf('europe', 'EU', 'iShares STOXX Europe 600', 'EXSA', 'IBIS', 'EUR', null),
  etf('americas', 'DE', 'iShares MSCI Germany', 'EWG', 'ARCA', 'USD', null),
  etf('americas', 'FR', 'iShares MSCI France', 'EWQ', 'ARCA', 'USD', null),
  etf('americas', 'GB', 'iShares MSCI United Kingdom', 'EWU', 'ARCA', 'USD', null),
  etf('americas', 'NO', 'iShares MSCI Norway', 'ENOR', 'BATS', 'USD', null),
  etf('americas', 'SE', 'iShares MSCI Sweden', 'EWD', 'ARCA', 'USD', 2586593),
  etf('americas', 'DK', 'iShares MSCI Denmark', 'EDEN', 'BATS', 'USD', 101484814),
  etf('americas', 'FI', 'iShares MSCI Finland', 'EFNL', 'BATS', 'USD', 101484816),
  etf('americas', 'JP', 'iShares MSCI Japan', 'EWJ', 'ARCA', 'USD', 253190534),
  etf('americas', 'HK', 'iShares MSCI Hong Kong', 'EWH', 'ARCA', 'USD', 2586543),
  etf('americas', 'CN', 'Xtrackers Harvest CSI 300', 'ASHR', 'ARCA', 'USD', 137868087),
  etf('americas', 'KR', 'iShares MSCI South Korea', 'EWY', 'ARCA', 'USD', 10753248),
  etf('americas', 'TW', 'iShares MSCI Taiwan', 'EWT', 'ARCA', 'USD', 253190576),
  etf('americas', 'IN', 'iShares MSCI India', 'INDA', 'BATS', 'USD', 101484826),
  etf('americas', 'BR', 'iShares MSCI Brazil', 'EWZ', 'ARCA', 'USD', 10753244),
];

// Shares outstanding (all classes, in the quoted line's units) from company filings, approximate, for heatmap sizing only.
export const SHARES_AS_OF = '2025-12-31';
const stock = (
  region: RegionId,
  country: string,
  name: string,
  symbol: string,
  exchange: string,
  currency: string,
  conid: number | null,
  shares: number,
) =>
  entry({
    name,
    region,
    country,
    kind: 'stock',
    symbol,
    secType: 'STK',
    exchange,
    currency,
    conid,
    shares,
    sharesAsOf: SHARES_AS_OF,
  });
const B = 1e9;

export const WORLD_COMPANIES: readonly WorldEntry[] = [
  stock('americas', 'US', 'Apple', 'AAPL', 'NASDAQ', 'USD', 265598, 14.8 * B),
  stock('americas', 'US', 'Microsoft', 'MSFT', 'NASDAQ', 'USD', 272093, 7.43 * B),
  stock('americas', 'US', 'Nvidia', 'NVDA', 'NASDAQ', 'USD', 4815747, 24.3 * B),
  stock('americas', 'US', 'Alphabet', 'GOOGL', 'NASDAQ', 'USD', 208813719, 12.1 * B),
  stock('americas', 'US', 'Amazon', 'AMZN', 'NASDAQ', 'USD', 3691937, 10.7 * B),
  stock('americas', 'US', 'Meta', 'META', 'NASDAQ', 'USD', 107113386, 2.52 * B),
  stock('americas', 'US', 'Broadcom', 'AVGO', 'NASDAQ', 'USD', 313130367, 4.72 * B),
  stock('americas', 'US', 'Tesla', 'TSLA', 'NASDAQ', 'USD', 76792991, 3.22 * B),
  stock('americas', 'US', 'Berkshire Hathaway', 'BRK B', 'NYSE', 'USD', 72063691, 2.16 * B),
  stock('americas', 'US', 'JPMorgan Chase', 'JPM', 'NYSE', 'USD', 1520593, 2.75 * B),
  stock('americas', 'US', 'Eli Lilly', 'LLY', 'NYSE', 'USD', 9160, 0.897 * B),
  stock('americas', 'US', 'Visa', 'V', 'NYSE', 'USD', 49462172, 1.94 * B),
  stock('americas', 'US', 'Walmart', 'WMT', 'NASDAQ', 'USD', 13824, 7.97 * B),
  stock('americas', 'US', 'Exxon Mobil', 'XOM', 'NYSE', 'USD', 895178251, 4.3 * B),
  stock('americas', 'US', 'Oracle', 'ORCL', 'NYSE', 'USD', 272800, 2.84 * B),
  stock('americas', 'US', 'Mastercard', 'MA', 'NYSE', 'USD', 38685693, 0.904 * B),
  stock('americas', 'US', 'Costco', 'COST', 'NASDAQ', 'USD', 272997, 0.443 * B),
  stock('europe', 'NL', 'ASML', 'ASML', 'AEB', 'EUR', 117589399, 0.393 * B),
  stock('europe', 'DE', 'SAP', 'SAP', 'IBIS', 'EUR', 14204, 1.17 * B),
  stock('europe', 'FR', 'LVMH', 'MC', 'SBF', 'EUR', 29612150, 0.497 * B),
  stock('europe', 'CH', 'Nestlé', 'NESN', 'EBS', 'CHF', 52238348, 2.58 * B),
  stock('europe', 'CH', 'Roche', 'ROP', 'EBS', 'CHF', 864274091, 0.863 * B),
  stock('europe', 'GB', 'AstraZeneca', 'AZN', 'LSE', 'GBP', 909330, 1.55 * B),
  stock('europe', 'GB', 'Shell', 'SHEL', 'LSE', 'GBP', 542125742, 5.9 * B),
  stock('europe', 'DE', 'Siemens', 'SIE', 'IBIS', 'EUR', 14217, 0.79 * B),
  stock('europe', 'FR', 'TotalEnergies', 'TTE', 'SBF', 'EUR', 29612193, 2.2 * B),
  stock('europe', 'DK', 'Novo Nordisk', 'NOVO.B', 'CPH', 'DKK', 652806383, 4.44 * B),
  stock('europe', 'NO', 'Equinor', 'EQNR', 'OSE', 'NOK', 12492456, 2.56 * B),
  stock('europe', 'NO', 'DNB', 'DNB', 'OSE', 'NOK', 500567119, 1.48 * B),
  stock('europe', 'SE', 'Atlas Copco', 'ATCO.A', 'SFB', 'SEK', 560782598, 4.87 * B),
  stock('europe', 'SE', 'Investor', 'INVE.B', 'SFB', 'SEK', 489524872, 3.06 * B),
  stock('asia', 'TW', 'TSMC', '2330', 'TWSE', 'TWD', 37928709, 25.9 * B),
  stock('asia', 'KR', 'Samsung Electronics', '005930', 'KRX', 'KRW', 17382528, 5.92 * B),
  stock('asia', 'JP', 'Toyota', '7203', 'TSEJ', 'JPY', 13905804, 13.0 * B),
  stock('asia', 'HK', 'Tencent', '700', 'SEHK', 'HKD', 152791428, 9.1 * B),
  stock('asia', 'HK', 'Alibaba', '9988', 'SEHK', 'HKD', 391638829, 19.1 * B),
  stock('asia', 'JP', 'Sony', '6758', 'TSEJ', 'JPY', 13905705, 6.0 * B),
  stock('asia', 'IN', 'Reliance Industries', 'RELIANCE', 'NSE', 'INR', 44652000, 13.5 * B),
  stock('asia', 'SA', 'Saudi Aramco', '2222', 'TADAWUL', 'SAR', 708373937, 242 * B),
  stock('asia', 'CN', 'Kweichow Moutai', '600519', 'SEHKNTL', 'CNH', 165302790, 1.256 * B),
];

const macro = (
  kind: WorldKind,
  name: string,
  symbol: string,
  secType: string,
  exchange: string,
  quote: string,
  currency: string,
  conid: number | null,
  scale?: number,
) =>
  entry({
    name,
    region: 'americas',
    country: 'World',
    kind,
    symbol,
    secType,
    exchange,
    quote,
    currency,
    conid,
    ...(scale ? { scale } : {}),
  });

// Brent has no fixed contract: the front month is found with search_futures and rolled (conid null here).
export const MACRO: readonly WorldEntry[] = [
  macro('fx', 'USD/NOK', 'USD.NOK', 'CASH', 'IDEALPRO', 'IDEALPRO', 'NOK', 37971206),
  macro('fx', 'EUR/NOK', 'EUR.NOK', 'CASH', 'IDEALPRO', 'IDEALPRO', 'NOK', 39453434),
  macro('fx', 'EUR/USD', 'EUR.USD', 'CASH', 'IDEALPRO', 'IDEALPRO', 'USD', 12087792),
  macro('rate', 'US 10Y yield', 'TNX', 'IND', 'CBOE', 'CBOE', 'USD', 416921, 0.1),
  macro('commodity', 'Brent', 'COIL', 'FUT', 'IPE', 'IPE', 'USD', null),
  macro('commodity', 'Gold', 'XAUUSD', 'CMDTY', 'SMART', 'SMART', 'USD', 69067924),
  macro('crypto', 'Bitcoin', 'BTC', 'CRYPTO', 'PAXOS', 'PAXOS', 'USD', 479624278),
  macro('index', 'VIX', 'VIX', 'IND', 'CBOE', 'CBOE', 'USD', 13455763),
];

const sector = (name: string, symbol: string, conid: number) =>
  etf('americas', 'US', name, symbol, 'ARCA', 'USD', conid);

export const SECTOR_ETFS: readonly WorldEntry[] = [
  sector('Technology', 'XLK', 4215230),
  sector('Financials', 'XLF', 4215220),
  sector('Health care', 'XLV', 4215205),
  sector('Energy', 'XLE', 4215217),
  sector('Industrials', 'XLI', 4215227),
  sector('Consumer discretionary', 'XLY', 4215215),
  sector('Consumer staples', 'XLP', 4215210),
  sector('Utilities', 'XLU', 4215235),
  sector('Materials', 'XLB', 4215200),
  sector('Real estate', 'XLRE', 209048377),
  sector('Communication services', 'XLC', 322317077),
];

export const WORLD_UNIVERSE: readonly WorldEntry[] = [
  ...WORLD_INDEXES,
  ...PROXY_ETFS,
  ...WORLD_COMPANIES,
  ...MACRO,
  ...SECTOR_ETFS,
];

// One row of a search_contracts result.
export type ContractRow = {
  underlying_contract_id?: number;
  exchange?: string;
  symbol?: string;
  description?: string;
  country_code?: string;
  sections?: { security_type?: string }[];
};
export type Resolved =
  | { status: 'ok'; conid: number; exchange: string; via?: string }
  | { status: 'unavailable'; reason: string };

const norm = (s: string) => s.toUpperCase().replace(/ /g, '.');

// The row for an entry: exact symbol and security type, on its exchange, else in its country (US for a US-listed line).
function matchRow(rows: ContractRow[], e: WorldEntry): (ContractRow & { underlying_contract_id: number }) | undefined {
  const hits = rows.filter(
    (r): r is ContractRow & { underlying_contract_id: number } =>
      r.underlying_contract_id != null &&
      r.symbol != null &&
      norm(r.symbol) === norm(e.symbol) &&
      (r.sections ?? []).some((s) => s.security_type === e.secType),
  );
  const country = e.secType === 'STK' && e.currency === 'USD' ? 'US' : e.country;
  return hits.find((r) => r.exchange === e.exchange) ?? hits.find((r) => r.country_code === country);
}

// Resolves an entry from the search rows for it and its proxy: its own contract, else the proxy ETF's, else unavailable.
export const NO_CONTRACT = 'IB has no contract';
export const NO_PRICES = 'IB returns no prices';

// The plain sentence a row without numbers shows. Stored reasons stay as written, so older wording (such as the
// bracketed subscription hint) still maps to the same sentence.
export function noDataText(status: string, reason: string | null): string {
  if (status !== 'unavailable') return 'Not synced yet';
  const r = (reason ?? '').toLowerCase();
  if (r.includes('no contract')) return 'IB has no contract for this.';
  if (r.includes('no prices')) return 'IB sends no prices, the market data subscription may be missing.';
  return 'No data from IB.';
}

export function resolveWorld(rows: ContractRow[], e: WorldEntry, proxy?: WorldEntry): Resolved {
  if (e.conid != null) return { status: 'ok', conid: e.conid, exchange: e.exchange };
  const own = matchRow(rows, e);
  if (own) return { status: 'ok', conid: own.underlying_contract_id, exchange: own.exchange ?? e.exchange };
  if (proxy) {
    if (proxy.conid != null) return { status: 'ok', conid: proxy.conid, exchange: proxy.exchange, via: proxy.key };
    const p = matchRow(rows, proxy);
    if (p)
      return { status: 'ok', conid: p.underlying_contract_id, exchange: p.exchange ?? proxy.exchange, via: proxy.key };
  }
  return { status: 'unavailable', reason: NO_CONTRACT };
}

export const WORLD_FIELDS = ['last', 'change', 'prior_close'];
export type WorldAsk = { conid: number; secType: string; quote: string; period?: string | null };
export type WorldCall = { tool: 'get_price_snapshot' | 'get_price_history'; input: Record<string, unknown> };
export type BatchKind = 'quotes' | 'topup' | 'backfill';

// Connector limits from the recording: 100 data points per snapshot call, 30 calls a minute; per query at most
// 10 snapshot or top-up calls, or 4 backfilled instruments (daily TWO_YEARS plus every weekly bar, step_count max 1000).
const SNAPSHOT_POINTS = 100;
const QUERY_CALLS = 10;
const BACKFILLS = 4;
const WEEKLY_BARS = 530;

const chunk = <T>(xs: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const history = (a: WorldAsk, rest: Record<string, unknown>): WorldCall => ({
  tool: 'get_price_history',
  input: { contract_id: a.conid, security_type: a.secType, exchange: a.quote, outside_rth: false, ...rest },
});

// The queries for a set of resolved entries, each a list of calls within the limits: quote snapshots, top-ups of the
// missing days (entries with a period) or full backfills.
export function worldBatches(asks: WorldAsk[], kind: BatchKind): WorldCall[][] {
  if (kind === 'quotes') {
    const per = Math.floor(SNAPSHOT_POINTS / WORLD_FIELDS.length / 10) * 10;
    const calls = chunk(
      asks.map((a) => `${a.conid}@${a.quote}`),
      per,
    ).map(
      (ids): WorldCall => ({
        tool: 'get_price_snapshot',
        input: { contract_id_exs: ids, market_data_names: WORLD_FIELDS },
      }),
    );
    return chunk(calls, QUERY_CALLS);
  }
  if (kind === 'topup')
    return chunk(
      asks.filter((a) => a.period).map((a) => history(a, { step: 'ONE_DAY', period: a.period })),
      QUERY_CALLS,
    );
  return chunk(asks, BACKFILLS).map((g) =>
    g.flatMap((a) => [
      history(a, { step: 'ONE_DAY', period: 'TWO_YEARS' }),
      history(a, { step: 'ONE_WEEK', step_count: WEEKLY_BARS }),
    ]),
  );
}

// A region's sync state in world.json: the region day it last synced, and the failed tries on `tryDay`.
export type RegionState = { synced?: string; tryDay?: string; tries?: number; lastTry?: number; error?: string };

const RETRIES = 2;
const RETRY_GAP = 30 * 60_000;

// Whether a region should sync now: `delay` minutes past its close (early close counted) on a day one of its venues
// trades, not yet synced that day, and fewer than 1 + RETRIES tries that day, the last one at least 30 minutes ago.
export function regionDue(region: Region, now: number, state: RegionState = {}): boolean {
  const t = zoneTime(now, region.zone);
  if (t.weekday === 'Sat' || t.weekday === 'Sun' || region.venues.every((v) => v.holidays.has(t.day))) return false;
  const close = region.earlyCloses?.has(t.day) ? (region.earlyClose ?? region.close) : region.close;
  if (t.min < close + region.delay || state.synced === t.day) return false;
  if (state.tryDay !== t.day) return true;
  return (state.tries ?? 0) <= RETRIES && now - (state.lastTry ?? 0) >= RETRY_GAP;
}

// What world.json keeps per entry that the backfill needs: how each universe key resolved, the first stored day of
// each backfilled history (set once, however short), the opened instruments and the region sync states.
export type Opened = {
  key: string;
  conid: number;
  secType: string;
  quote: string;
  at: number;
  name?: string;
  exchange?: string;
  currency?: string;
};
// The latest snapshot per key: IB's last, change and prior close, and when it was taken.
export type WorldQuote = { last: number | null; change: number | null; priorClose: number | null; at: number };
export type WorldState = {
  resolved: Record<string, Resolved>;
  quotes: Record<string, WorldQuote>;
  historyFrom: Record<string, string>;
  opened: Opened[];
  regions: Partial<Record<RegionId, RegionState>>;
};
export type QueueItem = WorldAsk & { key: string };

const SYNC_MARGIN = 15 * 60_000;

// The instruments still to backfill, opened ones first (newest first), then the universe in order. An entry with a
// `historyFrom` is done, also when IB had less than 10 years; unresolved and unavailable entries wait. Empty within
// 15 minutes before a region sync, so the backfill never delays one. An index shown through a proxy ETF uses the ETF's
// own history, so only the ETF is queued.
export function backfillQueue(world: WorldState, now: number): QueueItem[] {
  if (REGIONS.some((r) => regionDue(r, now + SYNC_MARGIN, world.regions[r.id]))) return [];
  const seen = new Set<string>();
  const out: QueueItem[] = [];
  const add = (item: QueueItem) => {
    if (seen.has(item.key) || world.historyFrom[item.key]) return;
    seen.add(item.key);
    out.push(item);
  };
  for (const o of [...world.opened].sort((a, b) => b.at - a.at))
    add({ key: o.key, conid: o.conid, secType: o.secType, quote: o.quote });
  for (const e of WORLD_UNIVERSE) {
    const r = world.resolved[e.key];
    if (r?.status === 'ok' && !r.via) add({ key: e.key, conid: r.conid, secType: e.secType, quote: e.quote });
  }
  return out;
}

// A futures row from search_futures; dates are YYYYMMDD.
export type FutureRow = {
  contract_id: number;
  exchange?: string;
  symbol?: string;
  last_trading_date?: string;
  contract_month?: string;
};
export type FrontMonth = {
  conid: number;
  exchange: string;
  symbol: string;
  month: string;
  lastTrading: string;
  rollOn: string;
  label: string;
};

const ROLL_DAYS = 5;
export const ROLLED_LABEL = 'front month, rolled';

const isoDay = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

// The weekday `n` trading days (Mon-Fri) before `day`.
function tradingDaysBefore(day: string, n: number): string {
  const t = new Date(`${day}T00:00:00Z`);
  while (n > 0) {
    t.setUTCDate(t.getUTCDate() - 1);
    if (t.getUTCDay() % 6 !== 0) n--;
  }
  return t.toISOString().slice(0, 10);
}

// The Brent contract to quote on `today`: the nearest expiry, rolled to the next one 5 trading days before its last
// trading day. Its history is labelled "front month, rolled" because it joins the stored closes of earlier contracts.
export function rollBrent(contracts: FutureRow[], today: string): FrontMonth | null {
  const rows = contracts
    .filter((c): c is FutureRow & { last_trading_date: string } => !!c.last_trading_date)
    .map((c) => ({ c, lastTrading: isoDay(c.last_trading_date) }))
    .sort((a, b) => a.lastTrading.localeCompare(b.lastTrading));
  for (const { c, lastTrading } of rows) {
    const rollOn = tradingDaysBefore(lastTrading, ROLL_DAYS);
    if (today < rollOn)
      return {
        conid: c.contract_id,
        exchange: c.exchange ?? 'IPE',
        symbol: c.symbol ?? '',
        month: c.contract_month ?? '',
        lastTrading,
        rollOn,
        label: ROLLED_LABEL,
      };
  }
  return null;
}

export type ChangeQuote = { last: number | null; dayPct?: number | null; day?: string | null };
export type Changes = {
  day: number | null;
  m1: number | null;
  ytd: number | null;
  y1: number | null;
  y5: number | null;
  y10: number | null;
};

const pct = (last: number, ref: number | undefined) => (ref ? Math.round(((last - ref) / ref) * 10000) / 100 : null);

// Day, 1M, YTD, 1Y, 5Y and 10Y change in percent (2 decimals) from the stored closes and the quote. Periods count back from
// the newest price day, so a weekend shows Friday's numbers. A reference before the first stored day is null, except a
// weekly bar up to 7 days after it. Day change is the quote's when it has one, else the last two closes.
export function changes(bars: Bar[], quote: ChangeQuote | null, today: string): Changes {
  const rows = bars.filter((b) => b.day <= today).sort((a, b) => a.day.localeCompare(b.day));
  const top = rows[rows.length - 1];
  const quoteDay = quote?.day;
  const quoteLast = quote?.last;
  const fresh = quoteLast != null && quoteDay && quoteDay <= today && (!top || quoteDay >= top.day);
  const series = fresh ? [...rows.filter((b) => b.day < quoteDay), { day: quoteDay, close: quoteLast }] : rows;
  const none = { day: null, m1: null, ytd: null, y1: null, y5: null, y10: null };
  if (!series.length) return quote?.dayPct != null ? { ...none, day: quote.dayPct } : none;
  const end = series[series.length - 1];
  const before = series.slice(0, -1);
  const ref = (target: string) => {
    for (let i = before.length - 1; i >= 0; i--) if (before[i].day <= target) return before[i].close;
    return before.length && before[0].day <= addDays(target, 7) ? before[0].close : undefined;
  };
  const back = (days: number) => pct(end.close, ref(addDays(end.day, -days)));
  return {
    day: fresh && quote?.dayPct != null ? quote.dayPct : pct(end.close, before[before.length - 1]?.close),
    m1: back(30),
    ytd: pct(end.close, ref(`${Number(end.day.slice(0, 4)) - 1}-12-31`)),
    y1: back(365),
    y5: back(1826),
    y10: back(3652),
  };
}

const weekOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

// The last close of each week (Monday to Sunday), oldest first; weekly bars pass through unchanged.
export function weeklyPoints(bars: Bar[]): Bar[] {
  const rows = [...bars].sort((a, b) => a.day.localeCompare(b.day));
  return rows.filter((b, i) => i === rows.length - 1 || weekOf(rows[i + 1].day) !== weekOf(b.day));
}

export type RowStatus = 'ok' | 'unavailable' | 'pending';
export type WorldRow = {
  key: string;
  name: string;
  symbol: string;
  kind: WorldKind;
  country: string;
  currency: string;
  status: RowStatus;
  reason: string | null;
  via: string | null;
  label: string | null;
  last: number | null;
  dayAbs: number | null;
  changes: Changes;
  day: string | null;
  stale: boolean;
  at: number | null;
  spark: Sparkline;
  cap: number | null;
};
export type WorldSection = { rows: WorldRow[]; asOf: number | null; error: string | null };
export type WorldView = {
  macro: WorldSection;
  regions: (WorldSection & { name: Section })[];
  companies: WorldSection & { sharesAsOf: string; notSized: number };
  sectors: WorldSection;
};

const SECTIONS: Section[] = ['US', 'Europe', 'Nordics', 'Asia', 'Other'];
const BY_KEY = new Map(WORLD_UNIVERSE.map((e) => [e.key, e]));
const REGION_BY_ID = new Map(REGIONS.map((r) => [r.id, r]));
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

export const fxKey = (base: string, quote: string) => instrumentKey(`${base}.${quote}`, 'IDEALPRO', 'CASH', quote);

// USD per unit of `currency` from the stored FX quotes (XXX.USD, else 1 / USD.XXX).
function usdRate(quotes: Record<string, WorldQuote>, currency: string): number | null {
  if (currency === 'USD') return 1;
  const direct = quotes[fxKey(currency, 'USD')]?.last;
  if (direct) return direct;
  const inverse = quotes[fxKey('USD', currency)]?.last;
  return inverse ? 1 / inverse : null;
}

const NONE: Changes = { day: null, m1: null, ytd: null, y1: null, y5: null, y10: null };

const empty = () => ({
  last: null,
  dayAbs: null,
  changes: NONE,
  day: null,
  stale: false,
  at: null,
  spark: { closes: [], up: null },
  cap: null,
});

function resolvedOf(e: WorldEntry, world: WorldState): Resolved | undefined {
  return (
    world.resolved[e.key] ?? (e.conid ? ({ status: 'ok', conid: e.conid, exchange: e.quote } as Resolved) : undefined)
  );
}

function rowBase(e: WorldEntry, proxy: WorldEntry | undefined) {
  return {
    key: e.key,
    name: e.name,
    symbol: e.symbol,
    kind: e.kind,
    country: e.country,
    currency: proxy?.currency ?? e.currency,
    via: proxy ? `via ${proxy.symbol} (ETF)` : null,
    label: e.symbol === 'COIL' && e.secType === 'FUT' ? ROLLED_LABEL : null,
  };
}

function dayPctOf(q: WorldQuote | undefined): number | null {
  const prior = q?.priorClose ?? (q?.last != null && q.change != null ? q.last - q.change : null);
  return q?.change != null && prior ? round((q.change / prior) * 100, 2) : null;
}

// Market cap in USD; GBP prices on LSE are in pence. None for a proxied entry or one without shares or an FX rate.
function marketCap(
  e: WorldEntry,
  raw: number | null,
  quotes: Record<string, WorldQuote>,
  proxied: boolean,
): number | null {
  const rate = usdRate(quotes, e.currency);
  const pence = e.currency === 'GBP' && e.exchange === 'LSE' ? 100 : 1;
  return e.shares && raw != null && rate != null && !proxied ? Math.round((e.shares * raw * rate) / pence) : null;
}

// One row: an unavailable entry has no numbers; an index without its own data shows its proxy ETF, labelled. The quote's
// day is in the region's zone, and a quote older than the region's last synced day is marked stale (shown with its date).
// Without a quote the newest stored close stands in, stale with its day.
export function worldRow(e: WorldEntry, world: WorldState, closes: Record<string, Bar[]>, now: number): WorldRow {
  // biome-ignore lint/style/noNonNullAssertion: every entry's region is one of the constant REGIONS
  const region = REGION_BY_ID.get(e.region)!;
  const today = zoneTime(now, region.zone).day;
  const r = resolvedOf(e, world);
  const proxy = r?.status === 'ok' && r.via ? BY_KEY.get(r.via) : undefined;
  const base = rowBase(e, proxy);
  if (!r) return { ...base, status: 'pending', reason: null, ...empty() };
  if (r.status === 'unavailable') return { ...base, status: 'unavailable', reason: r.reason, ...empty() };
  const key = proxy?.key ?? e.key;
  const scale = e.scale ?? 1;
  const bars = closes[key] ?? [];
  const q = world.quotes[key];
  const top = q ? undefined : bars.filter((b) => b.day <= today).at(-1);
  const raw = q?.last ?? top?.close ?? null;
  const day = q ? zoneTime(q.at, region.zone).day : (top?.day ?? null);
  const synced = world.regions[e.region]?.synced;
  const spark = sparkline(bars, today);
  return {
    ...base,
    status: 'ok',
    reason: null,
    last: raw != null ? round(raw * scale, 6) : null,
    dayAbs: q?.change != null ? round(q.change * scale, 6) : null,
    changes: changes(bars, q ? { last: q.last, dayPct: dayPctOf(q), day } : null, today),
    day,
    stale: !!top || !!(day && synced && day < synced),
    at: q?.at ?? null,
    spark: { ...spark, closes: spark.closes.map((c) => round(c * scale, 6)) },
    cap: marketCap(e, raw, world.quotes, !!proxy),
  };
}

function section(
  entries: readonly WorldEntry[],
  world: WorldState,
  closes: Record<string, Bar[]>,
  now: number,
): WorldSection {
  const rows = entries.map((e) => worldRow(e, world, closes, now));
  const ats = rows.map((r) => r.at).filter((a): a is number => a != null);
  const error = [...new Set(entries.map((e) => e.region))].map((id) => world.regions[id]?.error).find((x) => x) ?? null;
  return { rows, asOf: ats.length ? Math.max(...ats) : null, error };
}

// The Markets payload: macro strip, indexes by section, the biggest companies with market cap in USD, and the sector ETFs.
// `closes` holds the stored history per key (a proxied index reads its ETF's key).
export function worldView(world: WorldState, closes: Record<string, Bar[]>, now: number): WorldView {
  const companies = section(WORLD_COMPANIES, world, closes, now);
  return {
    macro: section(MACRO, world, closes, now),
    regions: SECTIONS.map((name) => ({
      name,
      ...section(
        WORLD_INDEXES.filter((e) => e.section === name),
        world,
        closes,
        now,
      ),
    })),
    companies: { ...companies, sharesAsOf: SHARES_AS_OF, notSized: companies.rows.filter((r) => r.cap == null).length },
    sectors: section(SECTOR_ETFS, world, closes, now),
  };
}

// Which detail page a key opens: tracked stocks, ETFs and watchlist symbols the stock page, other tracked keys the
// instrument page; null when only the server knows (an opened instrument).
export function detailPage(key: string, watchlist: readonly string[]): 'stock' | 'instrument' | null {
  const e = BY_KEY.get(key);
  if (e) return e.secType === 'STK' ? 'stock' : 'instrument';
  return watchlist.includes(key) ? 'stock' : null;
}

export type InstrumentInput = {
  key: string;
  row: WorldRow | null;
  quote: WorldQuote | null;
  bars: Bar[];
  historyFrom: string | null;
};
export type InstrumentNumbers = {
  last: number | null;
  at: number | null;
  dayAbs: number | null;
  changes: Changes;
  bars: Bar[];
  high52: number | null;
  low52: number | null;
  fromHighPct: number | null;
  fromLowPct: number | null;
  historyFrom: string | null;
};

// The instrument page's numbers: closes in display units (TNX as a yield), day to 10Y change, the 52-week range from the
// closes and the latest price, and the first stored day when IB has less than 10 years. An opened instrument counts days in New York.
export function instrumentNumbers(p: InstrumentInput, now: number): InstrumentNumbers {
  const scale = BY_KEY.get(p.key)?.scale ?? 1;
  // biome-ignore lint/style/noNonNullAssertion: every entry's region, and americas, is one of the constant REGIONS
  const zone = REGION_BY_ID.get(BY_KEY.get(p.key)?.region ?? 'americas')!.zone;
  const today = zoneTime(now, zone).day;
  const bars = scale === 1 ? p.bars : p.bars.map((b) => ({ day: b.day, close: round(b.close * scale, 6) }));
  const q = p.quote;
  const last = p.row ? p.row.last : q?.last != null ? round(q.last * scale, 6) : null;
  const dayAbs = p.row ? p.row.dayAbs : q?.change != null ? round(q.change * scale, 6) : null;
  const prior = q?.priorClose ?? (q?.last != null && q.change != null ? q.last - q.change : null);
  const ch =
    p.row?.status === 'ok'
      ? p.row.changes
      : changes(
          bars,
          q
            ? {
                last,
                dayPct: q.change != null && prior ? round((q.change / prior) * 100, 2) : null,
                day: zoneTime(q.at, zone).day,
              }
            : null,
          today,
        );
  const year = [
    ...bars.filter((b) => b.day > addDays(today, -365)).map((b) => b.close),
    ...(last != null ? [last] : []),
  ];
  const high52 = year.length ? Math.max(...year) : null;
  const low52 = year.length ? Math.min(...year) : null;
  const from = (ref: number | null) => (last != null && ref ? round(((last - ref) / ref) * 100, 2) : null);
  return {
    last,
    at: p.row?.at ?? q?.at ?? null,
    dayAbs,
    changes: ch,
    bars,
    high52,
    low52,
    fromHighPct: from(high52),
    fromLowPct: from(low52),
    historyFrom: p.historyFrom && p.historyFrom > addDays(today, -3652) ? p.historyFrom : null,
  };
}

// Heat colour step for a day change: 0 within ±0.25%, ±1 below 1%, ±2 below 2%, ±3 from 2%.
export function heatStep(dayPct: number | null): number {
  if (dayPct == null) return 0;
  const a = Math.abs(dayPct);
  const step = a < 0.25 ? 0 : a < 1 ? 1 : a < 2 ? 2 : 3;
  return dayPct < 0 && step ? -step : step;
}

export type Movers = { gainers: WorldRow[]; losers: WorldRow[] };

// Top gainers and losers by day % among the biggest companies plus watchlist stocks, from each listing's latest session.
export function movers(view: Pick<WorldView, 'companies'>, n: number, watchlist: WorldRow[] = []): Movers {
  const seen = new Set<string>();
  const rows = [...view.companies.rows, ...watchlist].filter((r) => {
    if (seen.has(r.key) || r.kind !== 'stock' || r.status !== 'ok' || r.stale || r.changes.day == null) return false;
    seen.add(r.key);
    return true;
  });
  const by = (sign: number) =>
    rows
      .filter((r) => sign * (r.changes.day ?? 0) > 0)
      .sort((a, b) => sign * ((b.changes.day ?? 0) - (a.changes.day ?? 0)))
      .slice(0, n);
  return { gainers: by(1), losers: by(-1) };
}

// Watchlist stocks as Movers rows: STK entries with a day %, without the universe's ETFs.
export function watchMoverRows(market: { watchlist: WatchEntry[]; quotes: Record<string, Quote> }): WorldRow[] {
  return market.watchlist
    .filter((e) => e.secType === 'STK' && BY_KEY.get(e.symbol)?.kind !== 'etf')
    .map((e) => {
      const q = market.quotes[e.symbol];
      return {
        key: e.symbol,
        name: e.name,
        symbol: e.symbol,
        kind: 'stock',
        country: '',
        currency: e.currency,
        status: q?.dayPct != null ? 'ok' : 'pending',
        reason: null,
        via: null,
        label: null,
        last: q?.last ?? null,
        dayAbs: q?.dayAbs ?? null,
        changes: { ...NONE, day: q?.dayPct ?? null, ytd: q?.ytdPct ?? null },
        day: null,
        stale: false,
        at: q?.at ?? null,
        spark: { closes: [], up: null },
        cap: null,
      };
    });
}

export type SectorRange = 'day' | 'm1' | 'ytd';
export type SectorBar = { key: string; symbol: string; name: string; value: number | null };

// The sector ETFs as signed bars for one range, biggest gain first, entries without a number last.
export function sectorRows(view: Pick<WorldView, 'sectors'>, range: SectorRange): SectorBar[] {
  const rows = view.sectors.rows
    .filter((r) => r.status === 'ok')
    .map((r) => ({ key: r.key, symbol: r.symbol, name: r.name, value: r.changes[range] }));
  return rows.sort((a, b) => (a.value == null ? (b.value == null ? 0 : 1) : b.value == null ? -1 : b.value - a.value));
}

export type Tile = { key: string; value: number };
export type Rect = { key: string; x: number; y: number; w: number; h: number };

function worst(row: number[], side: number): number {
  const s = row.reduce((a, b) => a + b, 0);
  return Math.max((side * side * Math.max(...row)) / (s * s), (s * s) / (side * side * Math.min(...row)));
}

// Squarified treemap: tiles with a positive value, biggest first, laid out in rows along the shorter side.
export function treemap(tiles: Tile[], width: number, height: number): Rect[] {
  const items = tiles.filter((t) => t.value > 0).sort((a, b) => b.value - a.value);
  const total = items.reduce((a, t) => a + t.value, 0);
  if (!total || width <= 0 || height <= 0) return [];
  const areas = items.map((t) => (t.value * width * height) / total);
  const out: Rect[] = [];
  let x = 0,
    y = 0,
    w = width,
    h = height,
    i = 0;
  while (i < items.length) {
    const side = Math.min(w, h);
    const row = [areas[i]];
    let j = i + 1;
    while (j < items.length && worst([...row, areas[j]], side) <= worst(row, side)) row.push(areas[j++]);
    const thick = row.reduce((a, b) => a + b, 0) / side;
    let at = w >= h ? y : x;
    row.forEach((area, k) => {
      const len = area / thick;
      const key = items[i + k].key;
      out.push(
        w >= h
          ? { key, x: round(x, 2), y: round(at, 2), w: round(thick, 2), h: round(len, 2) }
          : { key, x: round(at, 2), y: round(y, 2), w: round(len, 2), h: round(thick, 2) },
      );
      at += len;
    });
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    i = j;
  }
  return out;
}

// The per-device portfolio switch: only the stored value "shown" shows it; anything else, or nothing, hides it.
export const PORTFOLIO_PREF = 'av.finance.portfolio';
export const portfolioShown = (pref: string | null | undefined): boolean => pref === 'shown';

const askLine = (r: WorldRow & { last: number }) =>
  `- ${r.name}: ${fix2(r.last)}` +
  (r.changes.day !== null ? `, day ${signed(r.changes.day)}%` : '') +
  (r.changes.ytd !== null ? `, YTD ${signed(r.changes.ytd)}%` : '');

// The Markets Ask Claude prompt: MARKETS_ASK with the priced rows of each section appended, nothing personal.
export function marketsAsk(view: WorldView | null): string {
  const lines = [...MARKETS_ASK];
  if (!view) return lines.join('\n');
  const sections: [string, WorldSection][] = [
    ['Macro', view.macro],
    ...view.regions.map((r): [string, WorldSection] => [`Indexes ${r.name}`, r]),
    ['Biggest companies', view.companies],
    ['US sectors', view.sectors],
  ];
  for (const [title, s] of sections) {
    const rows = s.rows.filter((r): r is WorldRow & { last: number } => r.status === 'ok' && r.last !== null);
    if (rows.length) lines.push('', `${title}:`, ...rows.map(askLine));
  }
  return lines.join('\n');
}

const capText = (usd: number) => (usd >= 1e12 ? `$${fix2(usd / 1e12)}T` : `$${Math.round(usd / 1e9)}B`);

function textLine(r: WorldRow, cap = false): string {
  const name = r.name + (r.via ? ` (${r.via})` : '') + (r.label ? ` (${r.label})` : '');
  if (r.status === 'unavailable') return `- ${name}: No data from IB${r.reason ? ` (${r.reason})` : ''}`;
  if (r.status === 'pending' || r.last === null) return `- ${name}: not synced yet`;
  const c = r.changes;
  const nums: [string, number | null][] = [
    ['day', c.day],
    ['1M', c.m1],
    ['YTD', c.ytd],
    ['1Y', c.y1],
  ];
  const parts = [
    fix2(r.last),
    ...nums.filter((n): n is [string, number] => n[1] !== null).map(([l, v]) => `${l} ${signed(v)}%`),
  ];
  if (cap && r.cap !== null) parts.push(`cap ${capText(r.cap)}`);
  if (r.stale && r.day) parts.push(`quote from ${r.day}`);
  return `- ${name}: ${parts.join(', ')}`;
}

const sectionHead = (title: string, s: WorldSection, extra = '') =>
  `${title} (${s.asOf !== null ? `as of ${iso(s.asOf)}` : 'not synced yet'}${extra}${s.error ? `; last sync failed: ${s.error}` : ''}):`;

const sectionLines = (title: string, s: WorldSection, cap = false, extra = '') => [
  sectionHead(title, s, extra),
  ...(s.rows.length ? s.rows.map((r) => textLine(r, cap)) : ['- none']),
];

// The Markets page as plain text for Claude: macro, index regions, biggest companies by market cap, movers and sectors, unavailable entries named.
export function worldText(view: WorldView): string {
  const lines = sectionLines('Macro', view.macro);
  for (const r of view.regions) if (r.rows.length) lines.push('', ...sectionLines(`Indexes ${r.name}`, r));
  const c = view.companies;
  const byCap = { ...c, rows: [...c.rows].sort((a, b) => (b.cap ?? -1) - (a.cap ?? -1)) };
  const sized = `; shares as of ${c.sharesAsOf}${c.notSized ? `, ${c.notSized} not sized` : ''}`;
  lines.push('', ...sectionLines('Biggest companies by market cap', byCap, true, sized));
  const m = movers(view, 5);
  const mover = (r: WorldRow) => `${r.name} ${signed(r.changes.day ?? 0)}%`;
  if (m.gainers.length || m.losers.length)
    lines.push(
      '',
      'Movers (day):',
      `- Gainers: ${m.gainers.map(mover).join(', ') || 'none'}`,
      `- Losers: ${m.losers.map(mover).join(', ') || 'none'}`,
    );
  lines.push('', ...sectionLines('US sectors', view.sectors));
  return lines.join('\n');
}
