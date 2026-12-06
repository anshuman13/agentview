import { apiUrl, fetchJson } from '../app/api';
import type {
  Bar,
  Contract,
  Earnings,
  MarketData,
  OptionSnap,
  Quote,
  WatchEntry,
} from '../../../shared/finance/market';

export type MarketPage = MarketData & { closes: Record<string, Bar[]>; syncing: boolean };
export type StockPage = {
  entry: WatchEntry;
  quote: Quote | null;
  bars: Bar[];
  earnings: Earnings | null;
  options: OptionSnap | null;
  watched?: boolean;
};
export type SearchHit = Contract & { symbol: string };

// Search and options run an IB query on the mini, which may take up to 2 minutes.
const IB_WAIT = 130_000;
const q = (symbol: string) => `symbol=${encodeURIComponent(symbol)}`;

export const fetchMarket = () => fetchJson<MarketPage>(apiUrl('/api/finance/market'));
export const fetchStock = (symbol: string) => fetchJson<StockPage>(apiUrl(`/api/finance/stock?${q(symbol)}`));
export const searchMarket = (text: string) =>
  fetchJson<SearchHit[]>(apiUrl(`/api/finance/search?q=${encodeURIComponent(text)}`), undefined, IB_WAIT);
export const addWatch = (hit: SearchHit & { currency?: string }) =>
  fetchJson<{ added: string[] }>(apiUrl('/api/finance/watchlist'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(hit),
  });
export const removeWatch = (symbol: string) =>
  fetchJson<{ removed: string }>(apiUrl(`/api/finance/watchlist?${q(symbol)}`), { method: 'DELETE' });
export const refreshOptions = (symbol: string) =>
  fetchJson<{ options: OptionSnap | null }>(apiUrl(`/api/finance/options?${q(symbol)}`), { method: 'POST' }, IB_WAIT);
