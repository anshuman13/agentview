import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import { errText } from '../../../shared/util.js';
import { type HubFile, oldDays, type Snapshot } from '../../../shared/workspace/backups.js';
import { log } from '../log.js';
import { loadSettings } from '../settings.js';
import { hubBase, hubRunsHere } from './assistant.js';
import { notice, post } from './notify.js';

const DIR = path.join(os.homedir(), '.mekk/hub-backup');
const HUB_DB = 'databases/assistant.sqlite';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// A file is stored in parts, so one that grew writes only its last part again. A database changes in the middle, so its
// parts are small.
const partSize = (name: string) => (name.startsWith('databases/') ? 64 : 4096) * 1024;

type HubGet = (target: string, ms: number) => Promise<Response>;

const hubGet: HubGet = (target, ms) => fetch(`${hubBase()}${target}`, { signal: AbortSignal.timeout(ms) });

const daysDir = (dir: string) => path.join(dir, 'days');
const dayFile = (dir: string, day: string) => path.join(daysDir(dir), `${day}.json`);
const partFile = (dir: string, hash: string) => path.join(dir, 'parts', hash.slice(0, 2), hash);

export const backupDays = (dir = DIR) =>
  (existsSync(daysDir(dir)) ? readdirSync(daysDir(dir)) : [])
    .filter((n) => /^\d{4}-\d\d-\d\d\.json$/.test(n))
    .map((n) => n.slice(0, -5))
    .sort();

const localDay = (now: number) => new Date(now).toLocaleDateString('sv');

const loadDay = (dir: string, day: string) => readJsonSync<Snapshot>(dayFile(dir, day), { at: 0, files: [] });

function savePart(dir: string, data: Uint8Array) {
  const hash = new Bun.CryptoHasher('sha256').update(data).digest('hex');
  const file = partFile(dir, hash);
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, Bun.zstdCompressSync(new Uint8Array(data), { level: 12 }), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }
  return hash;
}

async function saveParts(dir: string, body: ReadableStream<Uint8Array> | null, max: number) {
  const parts: string[] = [];
  let held: Uint8Array[] = [];
  let size = 0;
  for await (const piece of body ?? []) {
    held.push(piece);
    size += piece.length;
    if (size < max) continue;
    let all = Buffer.concat(held);
    for (; all.length >= max; all = all.subarray(max)) parts.push(savePart(dir, all.subarray(0, max)));
    held = [all];
    size = all.length;
  }
  if (size) parts.push(savePart(dir, Buffer.concat(held)));
  return parts;
}

// Saves today's backup of the hub Mac: files unchanged since the last one are taken from it without a download, and of
// the others only the parts not stored yet are written. A failure saves no day, so the next hour tries again.
export async function backupHub(dir = DIR, get = hubGet, now = Date.now()) {
  mkdirSync(daysDir(dir), { recursive: true, mode: 0o700 });
  const r = await get('/backups', 120_000);
  if (!r.ok) throw new Error(`backups list: ${r.status}`);
  const { files } = (await r.json()) as { files: HubFile[] };
  const last = backupDays(dir).at(-1);
  const before = new Map((last ? loadDay(dir, last).files : []).map((f) => [f.path, f]));
  const saved: Snapshot['files'] = [];
  for (const f of files) {
    const old = before.get(f.path);
    if (old && old.size === f.size && old.mtime === f.mtime) {
      saved.push(old);
      continue;
    }
    const got = await get(`/backups/file?path=${encodeURIComponent(f.path)}`, 600_000);
    if (got.status === 404) continue; // deleted since the list
    if (!got.ok) throw new Error(`${f.path}: ${got.status}`);
    saved.push({ ...f, parts: await saveParts(dir, got.body, partSize(f.path)) });
  }
  writeJsonSync(dayFile(dir, localDay(now)), { at: now, files: saved } satisfies Snapshot);
  prune(dir, now);
}

function prune(dir: string, now: number) {
  for (const day of oldDays(backupDays(dir), now)) rmSync(dayFile(dir, day));
  const days = backupDays(dir).map((d) => loadDay(dir, d).files);
  // A day file that does not read would make its parts look unused.
  if (days.some((files) => !files.length)) return;
  const used = new Set(days.flatMap((files) => files.flatMap((f) => f.parts)));
  const parts = path.join(dir, 'parts');
  for (const sub of readdirSync(parts))
    for (const name of readdirSync(path.join(parts, sub))) if (!used.has(name)) rmSync(path.join(parts, sub, name));
}

// Writes a day's files under out, all of them or the one path given. Each part is checked against its hash.
export function restoreDay(dir: string, day: string, out: string, only?: string) {
  const files = loadDay(dir, day).files.filter((f) => !only || f.path === only);
  if (!files.length) throw new Error(`nothing to restore from ${day}`);
  for (const f of files) {
    const data = Buffer.concat(
      f.parts.map((hash) => {
        const part = Bun.zstdDecompressSync(new Uint8Array(readFileSync(partFile(dir, hash))));
        if (new Bun.CryptoHasher('sha256').update(part).digest('hex') !== hash)
          throw new Error(`${f.path}: damaged part`);
        return part;
      }),
    );
    const target = path.join(out, f.path);
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    writeFileSync(target, data, { mode: 0o600 });
  }
  return files.length;
}

// Restores the newest hub database into a temp folder and asks SQLite whether it is whole.
export function checkDatabase(dir = DIR) {
  const out = path.join(dir, 'check');
  try {
    restoreDay(dir, backupDays(dir).at(-1) ?? '', out, HUB_DB);
    const db = new Database(path.join(out, HUB_DB));
    try {
      return (db.query('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    } finally {
      db.close();
    }
  } catch (err) {
    return errText(err);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

// How many days old the newest backup is, counted from when the folder was made while there is none.
export function backupAge(dir: string, now: number) {
  const last = backupDays(dir).at(-1);
  return Math.floor((now - (last ? loadDay(dir, last).at : statSync(dir).birthtimeMs)) / DAY);
}

let running = false;

async function run() {
  if (running || !loadSettings().hubBackup || hubRunsHere()) return;
  if (backupDays().at(-1) === localDay(Date.now())) return;
  running = true;
  try {
    await backupHub();
    const state = checkDatabase();
    if (state === 'ok') log('hub backup', 'saved');
    else post('Mordin backup is damaged', 'Mordin backup', state.slice(0, 200), notice('failed', 'mordin'));
  } catch (err) {
    log('hub backup', 'failed', err);
    warn();
  } finally {
    running = false;
  }
}

// One notice a day. The day is kept in a file, so a server restart does not repeat it.
function warn() {
  const mark = path.join(DIR, 'warned.json');
  const now = Date.now();
  const age = backupAge(DIR, now);
  if (age < 2 || readJsonSync(mark, '') === localDay(now)) return;
  writeJsonSync(mark, localDay(now));
  post(
    `Mordin backup is ${age} days old`,
    'Mordin backup',
    `No new backup of Mordin has been saved for ${age} days.`,
    notice('failed', 'mordin'),
  );
}

// Looks each hour whether today's backup is there, so one that failed is tried again the same day.
export function startHubBackup() {
  setTimeout(run, 60_000);
  setInterval(run, HOUR);
}
