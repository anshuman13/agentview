import { apiUrl, fetchJson } from '../app/api';
import type { NetWorth, PersonalChange, PersonalData } from '../../../shared/personal';

export type PersonalPage = { data: PersonalData; investments: number | null };
export type PersonalSaved = { data: PersonalData; netWorth: NetWorth };
export type PayslipImport = { added: number; replaced: number; skipped: number; annual: number; refused: string[]; netWorth: NetWorth };

const post = <T>(path: string, body: unknown) =>
  fetchJson<T>(apiUrl(path), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const fetchPersonal = () => fetchJson<PersonalPage>(apiUrl('/api/finance/personal'));
export const changePersonal = (change: PersonalChange) => post<PersonalSaved>('/api/finance/personal', change);
export const importPayslips = (body: { path: string; password?: string }) => post<PayslipImport>('/api/finance/personal/import', body);
