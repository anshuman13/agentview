import { readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { jsonFile } from '../../../shared/node/json.js';
import { BadRequest } from '../../../shared/node/http.js';
import { financeData, financeRemote, postMini, readMini } from './finance.js';
import { pdfText } from './pdfText.js';
import { summary } from '../../../shared/finance/finance.js';
import { ymd } from '../../../shared/util.js';
import {
  addSnapshot,
  applyChange,
  emptyPersonal,
  mergePayslips,
  netWorth,
  parseAnnual,
  parsePayslip,
  NOT_PAYSLIP,
  type AnnualStatement,
  type NetWorth,
  type Payslip,
  type PersonalChange,
  type PersonalData,
} from '../../../shared/finance/personal.js';

const financeDir = path.join(os.homedir(), '.agentview', 'finance');
const store = jsonFile<PersonalData>(path.join(financeDir, 'personal.json'), emptyPersonal());

export const personalData = async (): Promise<PersonalData> => ({ ...emptyPersonal(), ...(await store.read()) });

// The portfolio total in NOK from finance.json, or null when nothing is held.
export async function investmentsNok(): Promise<number | null> {
  const d = await financeData();
  return d.holdings.length ? summary(d).totalNok : null;
}

const withSnapshot = async (d: PersonalData, now: number) =>
  addSnapshot(d, ymd(now), netWorth(d, await investmentsNok()));

// Applies one change from a sheet or the tool, writes it with today's net worth snapshot and answers with the new data.
export async function changePersonal(
  change: PersonalChange,
  now = Date.now(),
): Promise<{ data: PersonalData; netWorth: NetWorth }> {
  const data = await store.update(async (cur) => {
    const r = applyChange({ ...emptyPersonal(), ...cur }, change, ymd(now));
    if ('error' in r) throw new BadRequest(r.error);
    return withSnapshot(r.data, now);
  });
  return { data, netWorth: dayWorth(data, now) };
}

// Stores today's net worth snapshot, replacing an earlier one from the same day.
export const snapshotNetWorth = (now = Date.now()) =>
  store.update((cur) => withSnapshot({ ...emptyPersonal(), ...cur }, now));

const dayWorth = (data: PersonalData, now: number): NetWorth => {
  const today = data.snapshots.find((s) => s.day === ymd(now));
  // withSnapshot always stores today's snapshot before this runs.
  if (!today) throw new TypeError(`No net worth snapshot for ${ymd(now)}`);
  const { day: _, ...worth } = today;
  return worth;
};

export type PayslipImport = {
  added: number;
  replaced: number;
  skipped: number;
  annual: number;
  refused: string[];
  netWorth: NetWorth;
};

const isPdf = (file: string) => file.toLowerCase().endsWith('.pdf');

async function payslipFiles(target: string, pdf: boolean): Promise<string[]> {
  const info = await stat(target).catch(() => null);
  if (!info) throw new BadRequest(`No such file or folder: ${target}`);
  if (info.isFile()) return [target];
  const names = (await readdir(target))
    .filter((n) => (pdf ? /^(\d{4}-\d{2}|annual-\d{4})\.pdf$/i : /^(\d{4}-\d{2}|annual-\d{4})\.txt$/).test(n))
    .sort();
  if (!names.length) throw new BadRequest(`No payslip ${pdf ? 'PDF' : 'text'} files in ${target}`);
  return names.map((n) => path.join(target, n));
}

// Sorts the files under target into payslips, annual statements and the names of files that are neither.
async function readPayslips(target: string, password: string) {
  const slips: Payslip[] = [];
  const annual: AnnualStatement[] = [];
  const refused: string[] = [];
  for (const file of await payslipFiles(target, !!password)) {
    if (isPdf(file) && !password) throw new BadRequest('A PDF payslip needs password');
    const text = isPdf(file)
      ? await pdfText(new Uint8Array(await readFile(file)), password)
      : await readFile(file, 'utf8');
    const slip = parsePayslip(text, file);
    const year = slip ? null : parseAnnual(text, file);
    if (slip) slips.push(slip);
    else if (year) annual.push(year);
    else refused.push(path.basename(file));
  }
  return { slips, annual, refused };
}

// Reads payslip (YYYY-MM.txt) and annual statement (annual-YYYY.txt) text from a file or folder, by default
// ~/.agentview/finance/payslips/text. With a password it reads the PDFs instead, in memory; the password is not kept.
// Months edited by hand are kept; annual statements replace the same year.
export async function importPayslips(
  body: { path?: string; password?: string },
  now = Date.now(),
): Promise<PayslipImport> {
  const target = body.path
    ? path.resolve(body.path.replace(/^~(?=$|\/)/, os.homedir()))
    : path.join(financeDir, 'payslips', 'text');
  const { slips, annual, refused } = await readPayslips(target, body.password || '');
  if (!slips.length && !annual.length) throw new BadRequest(NOT_PAYSLIP);
  let merge = { added: 0, replaced: 0, skipped: 0 };
  const data = await store.update(async (cur) => {
    const d = { ...emptyPersonal(), ...cur };
    const { payslips, ...counts } = mergePayslips(d.payslips, slips);
    merge = counts;
    const years = new Set(annual.map((a) => a.year));
    const statements = [...d.annual.filter((a) => !years.has(a.year)), ...annual].sort((a, b) => a.year - b.year);
    return withSnapshot({ ...d, payslips, annual: statements }, now);
  });
  return { ...merge, annual: annual.length, refused, netWorth: dayWorth(data, now) };
}

// The tool's reads and writes: the local store on the mini, the mini's routes on the laptop.
export const readPersonal = async (
  remote = financeRemote(),
): Promise<{ data: PersonalData; investments: number | null }> =>
  remote
    ? readMini(remote, '/api/finance/personal')
    : { data: await personalData(), investments: await investmentsNok() };
export const writePersonal = (
  change: PersonalChange,
  remote = financeRemote(),
): Promise<{ data: PersonalData; netWorth: NetWorth }> =>
  remote ? postMini(remote, '/api/finance/personal', change) : changePersonal(change);
export const addPayslips = (
  body: { path?: string; password?: string },
  remote = financeRemote(),
): Promise<PayslipImport> => (remote ? postMini(remote, '/api/finance/personal/import', body) : importPayslips(body));
