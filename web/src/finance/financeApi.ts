import { apiUrl, fetchJson, postJson } from '../app/api';
import type { FinanceData, RowKind } from '../../../shared/finance/finance';

export type FinancePage = FinanceData & { syncing: boolean };
export type ImportResult = { added: number; holdings: number; skipped: number; message: string };
export type SyncResult = { syncing: boolean; message: string };

export const fetchFinance = () => fetchJson<FinancePage>(apiUrl('/api/finance'));
export const syncFinance = () => postJson<SyncResult>('/api/finance/sync', {});
export const importFinance = (body: { path: string } | { text: string; name: string }) =>
  postJson<ImportResult>('/api/finance/import', body);
export const addFinanceRows = (kind: RowKind, rows: unknown[]) =>
  postJson<ImportResult>('/api/finance/rows', { kind, rows });
export const uploadStatement = (f: Blob, name: string) =>
  fetchJson<ImportResult>(apiUrl(`/api/finance/upload?name=${encodeURIComponent(name)}`), {
    method: 'POST',
    headers: { 'content-type': f.type || 'application/octet-stream' },
    body: f,
  });
