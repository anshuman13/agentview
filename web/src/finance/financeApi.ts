import { apiUrl, fetchJson } from '../app/api';
import type { FinanceData, RowKind } from '../../../shared/finance';

export type FinancePage = FinanceData & { syncing: boolean };
export type ImportResult = { added: number; holdings: number; skipped: number; message: string };
export type SyncResult = { syncing: boolean; message: string };

const post = <T>(path: string, body: unknown) => fetchJson<T>(apiUrl(path), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const fetchFinance = () => fetchJson<FinancePage>(apiUrl('/api/finance'));
export const syncFinance = () => post<SyncResult>('/api/finance/sync', {});
export const importFinance = (body: { path: string } | { text: string; name: string }) => post<ImportResult>('/api/finance/import', body);
export const addFinanceRows = (kind: RowKind, rows: unknown[]) => post<ImportResult>('/api/finance/rows', { kind, rows });
export const uploadStatement = (f: Blob, name: string) =>
  fetchJson<ImportResult>(apiUrl(`/api/finance/upload?name=${encodeURIComponent(name)}`), { method: 'POST', headers: { 'content-type': f.type || 'application/octet-stream' }, body: f });
