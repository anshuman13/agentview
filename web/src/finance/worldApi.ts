import { apiUrl, fetchJson, postJson } from '../app/api';
import type { Bar } from '../../../shared/finance/market';
import type { Opened, RowStatus, WorldQuote, WorldRow, WorldView } from '../../../shared/finance/world';
import type { SyncResult } from './financeApi';
import type { SearchHit, StockPage } from './marketApi';

export type WorldPage = WorldView & { syncing: boolean };
export type InstrumentPage = {
  key: string;
  row: WorldRow | null;
  opened: Opened | null;
  quote: WorldQuote | null;
  bars: Bar[];
  historyFrom: string | null;
  status: RowStatus;
  reason: string | null;
  loading: boolean;
  stock: (StockPage & { watched: boolean }) | null;
};
export type OpenHit = SearchHit & { name?: string; currency?: string; country?: string };

export const fetchWorld = () => fetchJson<WorldPage>(apiUrl('/api/finance/world'));
export const fetchInstrument = (key: string) =>
  fetchJson<InstrumentPage>(apiUrl(`/api/finance/instrument?key=${encodeURIComponent(key)}`));
export const openInstrument = (hit: OpenHit) => postJson<{ key: string }>('/api/finance/open', hit);
export const fetchOpened = () => fetchJson<Opened[]>(apiUrl('/api/finance/opened'));
export const syncMarkets = () => postJson<SyncResult>('/api/finance/sync?view=markets', {});
