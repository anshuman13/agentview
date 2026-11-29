import { apiUrl, fetchJson } from '../app/api';
import type { Bar } from '../../../shared/market';
import type { Opened, RowStatus, WorldQuote, WorldRow, WorldView } from '../../../shared/world';
import type { SyncResult } from './financeApi';
import type { SearchHit, StockPage } from './marketApi';

export type WorldPage = WorldView & { syncing: boolean };
export type InstrumentPage = {
  key: string; row: WorldRow | null; opened: Opened | null; quote: WorldQuote | null; bars: Bar[]; historyFrom: string | null;
  status: RowStatus; reason: string | null; loading: boolean; stock: (StockPage & { watched: boolean }) | null;
};
export type OpenHit = SearchHit & { name?: string; currency?: string; country?: string };

const post = <T>(path: string, body: unknown) =>
  fetchJson<T>(apiUrl(path), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const fetchWorld = () => fetchJson<WorldPage>(apiUrl('/api/finance/world'));
export const fetchInstrument = (key: string) => fetchJson<InstrumentPage>(apiUrl(`/api/finance/instrument?key=${encodeURIComponent(key)}`));
export const openInstrument = (hit: OpenHit) => post<{ key: string }>('/api/finance/open', hit);
export const fetchOpened = () => fetchJson<Opened[]>(apiUrl('/api/finance/opened'));
export const syncMarkets = () => post<SyncResult>('/api/finance/sync?view=markets', {});
