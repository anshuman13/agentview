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
import { hubBase, hubConfigured, hubRunsHere } from './assistant.js';
import { post } from './notify.js';

const DIR = path.join(os.homedir(), '.agentview/mini-backups');
const LOCAL_DIR = path.join(os.homedir(), '.agentview/backups');
const HUB_OWN_DIR = path.join(os.homedir(), '.agentview/assistant/backups');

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

// Which copies an age watch looks at: the file prefix, the notice titles and how a body names a copy.
type Copies = { prefix: string; title: string; none: string; copy: string };

type Notify = (title: string, subtitle: string, body: string) => void;

export const HUB_COPIES: Copies = {
  prefix: 'assistant-',
  title: 'Hub backups',
  none: 'No hub backups pulled',
  copy: 'hub database copy',
};

// backup.sh --local writes the day's state tarball last, so its time is when this Mac's last full backup finished.
export const LOCAL_COPIES: Copies = {
  prefix: 'state-',
  title: 'Mac backups',
  none: 'No Mac backups made',
  copy: 'state backup of this Mac',
};

// Returns a check that notifies, at most once a day, while the newest copy with the prefix is over 2 days old.
// The mark file beside the copies holds the warned day on its first line, so a server restart does not post the same
// notice again, and, while no copy has arrived, the first check time on its second line, which stands in for the
// newest copy so a laptop whose pulls or backups always fail still gets the notice.
export function backupAgeWatch(dir: string, copies: Copies, notify: Notify) {
  const mark = path.join(dir, '.age-warned');
  return (now: number) => {
    const newest = newestCopy(dir, copies.prefix);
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
        `${copies.title} are ${days} days old`,
        copies.title,
        `The newest ${copies.copy} in ${dir} is ${days} days old.`,
      );
    else notify(copies.none, copies.title, `No ${copies.copy} has reached ${dir} in ${days} days.`);
  };
}

// The newest copy's time, 0 when there is none, undefined when the folder cannot be read. A missing folder counts as
// no copy yet and is made, so the first check mark can be written beside it: a Mac whose backup agent never ran
// still gets the notice.
function newestCopy(dir: string, prefix: string) {
  try {
    let newest = 0;
    for (const f of localFiles(dir)) if (f.name.startsWith(prefix)) newest = Math.max(newest, f.mtime);
    return newest;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return undefined;
    try {
      mkdirSync(dir, { recursive: true });
    } catch {
      return undefined;
    }
    return 0;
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

// Where the hub is from this Mac: here, on another Mac, or not set up at all.
export type HubWhere = 'here' | 'remote' | 'none';

export function hubWhere(): HubWhere {
  if (hubRunsHere()) return 'here';
  return hubConfigured() ? 'remote' : 'none';
}

// The age checks this Mac runs each hour. backup.sh reports a failure only in its log, so the hub Mac watches its own
// backups (no other Mac may pull them), a Mac that reaches a hub also watches the pulled hub copies, and a Mac with no
// hub configured watches only its own --local backups.
export function backupChecks(
  hub: HubWhere,
  notify: Notify = post,
  dirs = { hubOwn: HUB_OWN_DIR, pulled: DIR, local: LOCAL_DIR },
) {
  if (hub === 'here') return [backupAgeWatch(dirs.hubOwn, LOCAL_COPIES, notify)];
  const local = backupAgeWatch(dirs.local, LOCAL_COPIES, notify);
  if (hub === 'none') return [local];
  return [backupAgeWatch(dirs.pulled, HUB_COPIES, notify), local];
}

// Every hour, so a laptop that was asleep catches up when it wakes: a Mac that reaches a hub on another Mac pulls its
// backups, and every Mac then runs its age checks. Where the hub is is read each run, so a hubUrl set later applies
// without a restart; the checks keep their state in mark files, so making them again each run loses nothing.
export function startBackupPull() {
  const run = () => {
    const hub = hubWhere();
    const check = () => {
      for (const c of backupChecks(hub)) c(Date.now());
    };
    if (hub !== 'remote') return check();
    pullBackups()
      .catch((err) => console.error('backup pull:', errText(err)))
      .finally(check);
  };
  setTimeout(run, 60_000);
  setInterval(run, 3_600_000);
}
