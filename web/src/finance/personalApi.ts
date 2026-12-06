import { apiUrl, fetchJson, postJson } from '../app/api';
import type { NetWorth, PersonalChange, PersonalData } from '../../../shared/finance/personal';

export type PersonalPage = { data: PersonalData; investments: number | null };
export type PersonalSaved = { data: PersonalData; netWorth: NetWorth };
export type PayslipImport = {
  added: number;
  replaced: number;
  skipped: number;
  annual: number;
  refused: string[];
  netWorth: NetWorth;
};

export const fetchPersonal = () => fetchJson<PersonalPage>(apiUrl('/api/finance/personal'));
export const changePersonal = (change: PersonalChange) => postJson<PersonalSaved>('/api/finance/personal', change);
export const importPayslips = (body: { path: string; password?: string }) =>
  postJson<PayslipImport>('/api/finance/personal/import', body);
