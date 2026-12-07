import { Database } from 'bun:sqlite';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BACKUP_NAME, keepBackups, toPull, type BackupFile } from '../../../shared/workspace/backups.js';
import { errText } from '../../../shared/util.js';
import { hubBase } from './assistant.js';
import { post } from './notify.js';

const DIR = path.join(os.homedir(), '.agentview/mini-backups');

const DAY = 86_400_000;

const localFiles = (dir: string): BackupFile[] =>
  readdirSync(dir)
    .filter((n) => BACKUP_NAME.test(n))
    .map((name) => {
      const st = statSync(path.join(dir, name));
      return { name, size: st.size, mtime: st.mtimeMs };
    });

type HubGet = (target: string, ms: number) => Promise<Response>;

const hubGet: HubGet = (target, ms) => fetch(`${hubBase()}${target}`, { signal: AbortSignal.timeout(ms) });

let inFlight: Promise<void> | undefined;

// Copies the hub Mac's new backups here and keeps them by the keepBackups rule, then checks the newest hub database if it was just pulled.
// A call while a pull runs joins it, so an hourly run that outlasts the hour never writes the same .tmp twice.
export function pullBackups(dir = DIR, get = hubGet) {
  inFlight ??= pull(dir, get).finally(() => (inFlight = undefined));
  return inFlight;
}

// A .tmp over an hour old was left by a restart mid-download; BACKUP_NAME never matches it, so nothing else removes it.
function dropStaleTmp(dir: string) {
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.tmp')) continue;
    const file = path.join(dir, name);
    if (Date.now() - statSync(file).mtimeMs > 3_600_000) unlinkSync(file);
  }
}

async function pull(dir: string, get: HubGet) {
  mkdirSync(dir, { recursive: true });
  dropStaleTmp(dir);
  const r = await get('/backups', 20_000);
  if (!r.ok) throw new Error(`backups list: ${r.status}`);
  const { files } = (await r.json()) as { files: BackupFile[] };
  const pulled = toPull(files, localFiles(dir));
  const failed: string[] = [];
  let newDb = false;
  for (const f of pulled) {
    try {
      await pullFile(dir, f, get);
      newDb ||= f.name.startsWith('assistant-');
    } catch (err) {
      failed.push(`${f.name}: ${errText(err)}`);
    }
  }
  const local = localFiles(dir);
  const keep = new Set(keepBackups(local, Date.now()));
  for (const f of local) if (!keep.has(f)) unlinkSync(path.join(dir, f.name));
  if (newDb) checkNewestDb(dir);
  if (failed.length) throw new Error(failed.join('; '));
}

// Each file in its own try, so one too large to fetch in time, or pruned on the hub after the list, does not stop the
// files listed after it every hour.
async function pullFile(dir: string, f: BackupFile, get: HubGet) {
  const got = await get(`/backups/file?name=${encodeURIComponent(f.name)}`, 300_000);
  if (!got.ok) throw new Error(String(got.status));
  const tmp = path.join(dir, `${f.name}.tmp`);
  await Bun.write(tmp, got);
  utimesSync(tmp, new Date(), new Date(f.mtime));
  renameSync(tmp, path.join(dir, f.name));
}

function checkNewestDb(dir: string) {
  const db = localFiles(dir)
    .map((f) => f.name)
    .filter((n) => n.startsWith('assistant-'))
    .sort()
    .at(-1);
  if (!db) return;
  let result: string;
  try {
    const conn = new Database(path.join(dir, db), { readonly: true });
    try {
      result = (conn.query('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    } finally {
      conn.close();
    }
  } catch (err) {
    result = errText(err);
  }
  if (result !== 'ok') post('Backup database is damaged', db, result.slice(0, 200));
}

// Returns a check that notifies, at most once a day, while the newest pulled hub database is over 2 days old.
// The mark file beside the copies holds the warned day on its first line, so a server restart does not post the same
// notice again, and, while no copy has arrived, the first check time on its second line, which stands in for the
// newest copy so a laptop whose pulls always fail still gets the notice.
export function backupAgeWatch(dir: string, notify: (title: string, subtitle: string, body: string) => void) {
  const mark = path.join(dir, '.age-warned');
  return (now: number) => {
    const newest = newestDb(dir);
    if (newest === undefined) return;
    const m = readMark(mark);
    const first = newest ? 0 : m.first || now;
    if (!(newest || m.first)) writeMark(mark, m.day, first);
    const since = newest || first;
    const today = new Date(now).toDateString();
    if (now - since <= 2 * DAY || m.day === today) return;
    writeMark(mark, today, first);
    const days = Math.floor((now - since) / DAY);
    if (newest)
      notify(
        `Backups are ${days} days old`,
        'Hub backups',
        `The newest hub database copy in ${dir} is ${days} days old.`,
      );
    else notify('No hub backups pulled', 'Hub backups', `No hub database copy has reached ${dir} in ${days} days.`);
  };
}

// The newest assistant-* copy's time, 0 when there is none, undefined when the folder cannot be read.
function newestDb(dir: string) {
  try {
    let newest = 0;
    for (const f of localFiles(dir)) if (f.name.startsWith('assistant-')) newest = Math.max(newest, f.mtime);
    return newest;
  } catch {
    return undefined;
  }
}

function readMark(mark: string) {
  try {
    const [day = '', first = ''] = readFileSync(mark, 'utf8').split('\n');
    return { day, first: Number(first) || 0 };
  } catch {
    return { day: '', first: 0 };
  }
}

function writeMark(mark: string, day: string, first: number) {
  try {
    writeFileSync(mark, first ? `${day}\n${first}` : day);
  } catch {
    // An unwritable mark only means the notice may repeat after a restart.
  }
}

// On a Mac without the hub: try every hour, so a laptop that was asleep catches up when it wakes.
export function startBackupPull() {
  if (new URL(hubBase()).hostname === 'localhost') return;
  const checkAge = backupAgeWatch(DIR, post);
  const run = () =>
    pullBackups()
      .catch((err) => console.error('backup pull:', errText(err)))
      .finally(() => checkAge(Date.now()));
  setTimeout(run, 60_000);
  setInterval(run, 3_600_000);
}
