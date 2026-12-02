import os from 'node:os';
import path from 'node:path';
import { jsonFile, BadRequest } from '../json.js';
import { financeData } from './finance.js';
import { summary } from '../../../shared/finance.js';
import { addSnapshot, applyChange, emptyPersonal, netWorth, type NetWorth, type PersonalChange, type PersonalData } from '../../../shared/personal.js';

const store = jsonFile<PersonalData>(path.join(os.homedir(), '.agentview', 'finance', 'personal.json'), emptyPersonal());

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export const personalData = async (): Promise<PersonalData> => ({ ...emptyPersonal(), ...(await store.read()) });

// The portfolio total in NOK from finance.json, or null when nothing is held.
export async function investmentsNok(): Promise<number | null> {
  const d = await financeData();
  return d.holdings.length ? summary(d).totalNok : null;
}

const withSnapshot = async (d: PersonalData, now: number) => addSnapshot(d, localDay(now), netWorth(d, await investmentsNok()));

// Applies one change from a sheet or the tool, writes it with today's net worth snapshot and answers with the new data.
export async function changePersonal(change: PersonalChange, now = Date.now()): Promise<{ data: PersonalData; netWorth: NetWorth }> {
  const data = await store.update(async (cur) => {
    const r = applyChange({ ...emptyPersonal(), ...cur }, change, localDay(now));
    if ('error' in r) throw new BadRequest(r.error);
    return withSnapshot(r.data, now);
  });
  const { day: _, ...worth } = data.snapshots.find((s) => s.day === localDay(now))!;
  return { data, netWorth: worth };
}

// Stores today's net worth snapshot, replacing an earlier one from the same day.
export const snapshotNetWorth = (now = Date.now()) => store.update((cur) => withSnapshot({ ...emptyPersonal(), ...cur }, now));
