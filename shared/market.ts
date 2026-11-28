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
