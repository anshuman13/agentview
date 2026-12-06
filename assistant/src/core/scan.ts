import type { Database } from 'bun:sqlite';
import { errText } from '../../../shared/util.js';
import { getMeta, setMeta } from './db.js';
import { loop, once } from './once.js';
import { hm, inWeekHours, workSlotDue } from './time.js';
import { MIN } from '../../../shared/time.js';
import type { ScanHealth } from '../../../shared/hub/types.js';
import { pausedScans, type Paused } from './claude.js';
import { pushNtfy } from '../../../shared/node/ntfy.js';

export type Counts = Record<string, number>;
export type Scanner = {
  setUp(): boolean;
  paused(db: Database): Promise<boolean>;
  run(db: Database): Promise<Counts>;
  dry?(db: Database): Promise<unknown>;
  everyDay?(db: Database): boolean;
};
type ScanCost = {
  at: number;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  usd: number;
  turns: number;
};

const key = (name: string) => `scan:${name}`;
const COSTS = 20;

export const scanCosts = (db: Database, name = 'slack'): ScanCost[] => {
  try {
    return JSON.parse(getMeta(db, `${key(name)}:cost`) ?? '[]');
  } catch {
    return [];
  }
};

// Keeps the last 20 runs' token counts and cost under scan:<name>:cost, newest first.
export function noteCost(db: Database, name: string, c: ScanCost) {
  setMeta(db, `${key(name)}:cost`, JSON.stringify([c, ...scanCosts(db, name)].slice(0, COSTS)));
}

function note(db: Database, name: string, fields: Partial<ScanHealth>) {
  const prev = JSON.parse(getMeta(db, key(name)) ?? '{}') as ScanHealth;
  setMeta(db, key(name), JSON.stringify({ ...prev, scan: name, ...fields }));
}

// Records the last success with its counts, or the last error, under scan:<name>.
export async function recordScan(db: Database, name: string, fn: () => Promise<Counts>) {
  try {
    const counts = await fn();
    note(db, name, { ok: Date.now(), counts });
    return counts;
  } catch (err) {
    note(db, name, { error: errText(err), failed: Date.now() });
    throw err;
  }
}

// One recorded scan; a call while the same scan runs joins it.
export const runScan = (db: Database, name: string, fn: () => Promise<Counts>) =>
  once(key(name), () => recordScan(db, name, fn));

export function scanHealth(db: Database, missing: string[] = []): ScanHealth[] {
  const rows = db
    .prepare("SELECT value FROM meta WHERE key LIKE 'scan:%' AND key NOT LIKE '%:cost' ORDER BY key")
    .all() as { value: string }[];
  const health = rows
    .map((r) => JSON.parse(r.value) as ScanHealth)
    .filter((h) => h.scan !== 'calendar' && !missing.includes(h.scan));
  return [...health, ...missing.map((scan) => ({ scan, missing: true }))];
}

const BACKOFF = [2, 5, 10].map((m) => m * MIN);

// After a failed run the next try comes 2, 5, then 10 minutes later inside work hours; then only the slots until a success.
export function backoff() {
  let fails = 0;
  let at = 0;
  return {
    due: (now: number) =>
      fails > 0 && fails <= BACKOFF.length && now - at >= BACKOFF[fails - 1] && inWeekHours(now, 7, 19),
    done: (ok: boolean, now: number) => {
      fails = ok ? 0 : fails + 1;
      at = now;
    },
  };
}

// Runs a set-up scan once per slot of `every` from 07:00 to 19:00 on weekdays (every day until 22:00 while everyDay says so),
// sooner after a failure, and skips it while paused.
export function startScan(name: string, s: Scanner, every: number, db: () => Database, tick = MIN) {
  let tried = 0;
  const retry = backoff();
  loop(
    name,
    tick,
    async () => {
      const now = Date.now();
      if (
        !s.setUp() ||
        !(workSlotDue(tried, every, now, s.everyDay?.(db()) ?? false) || retry.due(now)) ||
        (await s.paused(db()))
      )
        return;
      tried = now;
      try {
        await s.run(db());
        retry.done(true, Date.now());
      } catch (err) {
        retry.done(false, Date.now());
        throw err;
      }
    },
    true,
  );
}

const STALL = 45 * MIN;

// Pushes once when a set-up scan has had no success for 45 minutes of work hours; after its next success it can push again.
export async function checkStalls(
  db: Database,
  sources: Record<string, () => boolean>,
  since: number,
  now = Date.now(),
  push = pushNtfy,
) {
  if (!inWeekHours(now, 7, 19)) return;
  const dayStart = new Date(now).setHours(7, 0, 0, 0);
  const health = scanHealth(db);
  const paused = pausedScans(db, now);
  for (const [name, setUp] of Object.entries(sources)) {
    if (!setUp()) continue;
    const h = health.find((x) => x.scan === name);
    const ok = h?.ok ?? 0;
    if (now - Math.max(ok, dayStart, since) < STALL || getMeta(db, `stall:${name}`) === String(ok)) continue;
    note(db, name, { stalled: Math.max(ok, dayStart, since) });
    const reason = stallReason(
      paused.find((x) => x.scan === name.split(':')[0]),
      h,
      ok,
    );
    if (await push(`${name} scan stalled`, '', reason, '')) setMeta(db, `stall:${name}`, String(ok));
  }
}

function stallReason(p: Paused | undefined, h: ScanHealth | undefined, ok: number) {
  if (p) return `paused: usage limit until ${hm(p.until)}`;
  if (h?.error && (h.failed ?? 0) > ok) return h.error;
  return `no success since ${ok ? hm(ok) : 'the hub started'}`;
}

export function startStallWatch(db: () => Database, sources: Record<string, () => boolean>) {
  const since = Date.now();
  loop('stall', MIN, () => checkStalls(db(), sources, since));
}
