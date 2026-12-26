import type { Database, SQLQueryBindings } from 'bun:sqlite';
import { DAY } from '../../../shared/time.js';
import { moved, type Moved } from '../../../shared/tasks/moves.js';
import { TABLES, currentVersion, isProfile, nextVersion, stmt, type Profile } from './db.js';

export class SyncError extends Error {}

export type Change = {
  table: string;
  id: string;
  profile: Profile;
  deleted?: boolean;
  updated_at: number;
  fields: Record<string, unknown>;
  field_times?: Record<string, number>;
};

export type PulledChange = Change & {
  version: number;
  deleted: boolean;
  field_times: Record<string, number>;
};

type PullResult = {
  version: number;
  changes: PulledChange[];
  hasMore: boolean;
};

function invalid(change: Change): string | null {
  try {
    check(change);
    return null;
  } catch (err) {
    if (err instanceof SyncError) return err.message;
    throw err;
  }
}

function check(change: Change) {
  if (!change || typeof change !== 'object') throw new SyncError('Invalid change');
  if (!Object.hasOwn(TABLES, change.table)) {
    throw new SyncError(`Invalid table: ${change.table}`);
  }
  if (typeof change.id !== 'string' || !change.id) {
    throw new SyncError(`Invalid id: must be non-empty string`);
  }
  if (!isProfile(change.profile)) {
    throw new SyncError(`Invalid profile: ${change.profile}`);
  }
  if (typeof change.updated_at !== 'number' || !Number.isFinite(change.updated_at)) {
    throw new SyncError(`Invalid updated_at: must be a finite number`);
  }
  if (!change.fields || typeof change.fields !== 'object' || Array.isArray(change.fields)) {
    throw new SyncError('Invalid fields: must be an object');
  }
  checkFields(change);
}

function checkFields(change: Change) {
  const validColumns = TABLES[change.table];
  for (const field of Object.keys(change.fields)) {
    if (!validColumns.includes(field)) {
      throw new SyncError(`Invalid field ${field} for table ${change.table}`);
    }
    const value = change.fields[field];
    if (value !== null && typeof value !== 'string' && typeof value !== 'number') {
      throw new SyncError(`Invalid value type for ${field}: must be string, number, or null`);
    }
  }
  if (change.field_times) {
    for (const [field, time] of Object.entries(change.field_times)) {
      if (typeof time !== 'number' || !Number.isFinite(time)) {
        throw new SyncError(`Invalid field_times.${field}: must be a finite number`);
      }
    }
  }
}

export type Rejected = { table: string; id: string; reason: string };

export function applyChanges(db: Database, changes: Change[]): { version: number; applied: number } {
  for (const change of changes) check(change);
  return write(db, changes);
}

// Applies the valid changes and returns the invalid ones, so one bad change does not block the batch.
function applyValid(
  db: Database,
  changes: Change[],
  app: App | undefined,
): { version: number; applied: number; rejected: Rejected[] } {
  const good: Change[] = [];
  const rejected: Rejected[] = [];
  for (const change of changes) {
    const reason = invalid(change);
    if (reason === null) good.push(capTimes(change, Date.now()));
    else rejected.push({ table: String(change?.table), id: String(change?.id), reason });
  }
  return { ...write(db, good, app), rejected };
}

type StoredRow = { version: number; updated_at: number; field_times: string | null; deleted: number };
type StoredItem = StoredRow & Moved & { source: string | null };

type Merge = {
  valuesToSet: Record<string, unknown>;
  fieldTimes: Record<string, number>;
  deleted: number;
  hasChanges: boolean;
};

// The app that pushed a text is kept beside the text's time, as "text@phone" with the same time, so another device can say
// where the text was written. A client that does not know these keys leaves them alone, and one that is out of date has
// another time than the text.
const SIGNED = new Set(['title', 'text', 'notes', 'name', 'prompt', 'schedule']);
const APPS = ['phone', 'mac', 'chat'] as const;
export type App = (typeof APPS)[number];
export const isApp = (v: unknown): v is App => APPS.includes(v as App);

function sign(times: Record<string, number>, field: string, app: App | undefined) {
  if (!SIGNED.has(field)) return;
  for (const a of APPS) delete times[`${field}@${a}`];
  if (app) times[`${field}@${app}`] = times[field];
}

function mergeChange(change: Change, row: StoredRow | null, app: App | undefined): Merge {
  const { deleted, updated_at, fields, field_times } = change;
  const storedFieldTimes: Record<string, number> = row?.field_times ? JSON.parse(row.field_times) : {};
  const merge: Merge = {
    valuesToSet: {},
    fieldTimes: { ...storedFieldTimes },
    deleted: row?.deleted ?? 0,
    hasChanges: false,
  };

  for (const [field, value] of Object.entries(fields)) {
    const changeFieldTime = field_times?.[field] ?? updated_at;
    if (changeFieldTime > (storedFieldTimes[field] ?? 0)) {
      merge.valuesToSet[field] = value;
      merge.fieldTimes[field] = changeFieldTime;
      sign(merge.fieldTimes, field, app);
      merge.hasChanges = true;
    }
  }

  if (deleted !== undefined && updated_at > (storedFieldTimes.deleted ?? 0)) {
    merge.deleted = deleted ? 1 : 0;
    merge.fieldTimes.deleted = updated_at;
    merge.hasChanges = true;
  }
  return merge;
}

// A new due day is noted beside it, whichever app or job sent it, unless the change brings the list itself.
function noteMove(change: Change, merge: Merge, row: StoredItem) {
  if (!('at' in merge.valuesToSet) || 'moves' in change.fields || row.source === 'calendar') return;
  const at = merge.fieldTimes.at;
  const moves = JSON.stringify(moved(row, merge.valuesToSet.at, 'you', at));
  if (moves === (row.moves ?? '[]')) return;
  merge.valuesToSet.moves = moves;
  merge.fieldTimes.moves = Math.max(at, (merge.fieldTimes.moves ?? 0) + 1);
}

function insertRow(db: Database, change: Change, merge: Merge, version: number, updatedAt: number) {
  const allColumns = [
    'id',
    'profile',
    'version',
    'updated_at',
    'deleted',
    'field_times',
    ...Object.keys(merge.valuesToSet),
  ];
  const vals = [
    change.id,
    change.profile,
    version,
    updatedAt,
    merge.deleted,
    JSON.stringify(merge.fieldTimes),
    ...Object.values(merge.valuesToSet),
  ];
  const sql = `INSERT INTO ${change.table} (${allColumns.join(', ')}) VALUES (${allColumns.map(() => '?').join(', ')})`;
  stmt(db, sql).run(...(vals as SQLQueryBindings[]));
}

function updateRow(db: Database, change: Change, merge: Merge, version: number, updatedAt: number) {
  const setClauses = ['version = ?', 'updated_at = ?', 'deleted = ?', 'field_times = ?'];
  const vals: SQLQueryBindings[] = [version, updatedAt, merge.deleted, JSON.stringify(merge.fieldTimes)];
  for (const [field, value] of Object.entries(merge.valuesToSet)) {
    setClauses.push(`${field} = ?`);
    vals.push(value as SQLQueryBindings);
  }
  vals.push(change.id, change.profile);
  stmt(db, `UPDATE ${change.table} SET ${setClauses.join(', ')} WHERE id = ? AND profile = ?`).run(...vals);
}

// A device's times come from its own clock. One that runs ahead would win every field until that time came, so no
// device time is taken later than the hub's clock. The hub's own writes go through applyChanges with its clock.
// A thread row is written by both sides in turn, each timed after the other, so there the phone's own time is kept: the
// phone would hold a capped question for newer than the answer and ask it again.
function capTimes(change: Change, now: number): Change {
  const latest = change.table === 'thread' ? now + DAY : now;
  const cap = (t: number) => Math.min(t, latest);
  const times =
    change.field_times && Object.fromEntries(Object.entries(change.field_times).map(([f, t]) => [f, cap(t)]));
  return { ...change, updated_at: cap(change.updated_at), ...(times && { field_times: times }) };
}

function applyChange(db: Database, change: Change, app: App | undefined): number | null {
  const due = change.table === 'items' ? ', source, at, rolled_from, moves' : '';
  const row = stmt(
    db,
    `SELECT version, updated_at, field_times, deleted${due} FROM ${change.table} WHERE id = ? AND profile = ?`,
  ).get(change.id, change.profile) as StoredItem | null;
  const merge = mergeChange(change, row, app);
  if (!merge.hasChanges) return null;
  if (row && due) noteMove(change, merge, row);

  const version = nextVersion(db);
  const updatedAt = Math.max(row?.updated_at ?? 0, change.updated_at);
  if (row) updateRow(db, change, merge, version, updatedAt);
  else insertRow(db, change, merge, version, updatedAt);
  return version;
}

function write(db: Database, changes: Change[], app?: App): { version: number; applied: number } {
  let maxVersion = 0;
  let applied = 0;

  const txn = db.transaction(() => {
    for (const change of changes) {
      const version = applyChange(db, change, app);
      if (version === null) continue;
      maxVersion = Math.max(maxVersion, version);
      applied++;
    }
  });

  txn();

  return { version: maxVersion, applied };
}

// Pushes and pulls in one step. The since check runs before the push, which would otherwise raise the hub version past it.
export function exchange(
  db: Database,
  since: number,
  changes: Change[],
  app?: App,
): PullResult & { rejected: Rejected[] } {
  if (since > currentVersion(db)) since = 0;
  const { rejected } = applyValid(db, changes, app);
  return { ...pullChanges(db, since), rejected };
}

type PulledRow = {
  id: string;
  profile: Profile;
  version: number;
  updated_at: number;
  deleted: number;
  field_times: string;
  [col: string]: unknown;
};

function pulledChange(table: string, row: PulledRow): PulledChange {
  const fields: Record<string, unknown> = {};
  for (const col of TABLES[table]) fields[col] = row[col];
  return {
    table,
    id: row.id,
    profile: row.profile,
    deleted: row.deleted === 1,
    updated_at: row.updated_at,
    version: row.version,
    fields,
    field_times: JSON.parse(row.field_times),
  };
}

export function pullChanges(db: Database, since: number, limit = 1000): PullResult {
  // A device ahead of the hub, as after a restore from backup, would never see the rows written since, so it gets them all.
  const head = currentVersion(db);
  if (since > head) since = 0;
  // Most polls find nothing new, so they skip the table queries.
  if (since === head) return { version: since, changes: [], hasMore: false };
  // Versions are unique across tables, so the page ends at the limit-th version after since and each table reads only its part.
  const tables = Object.keys(TABLES);
  const versions = tables.map((t) => `SELECT version FROM ${t} WHERE version > ?`).join(' UNION ALL ');
  const last = stmt(db, `SELECT version FROM (${versions}) ORDER BY version LIMIT 1 OFFSET ?`).get(
    ...tables.map(() => since),
    limit,
  ) as { version: number } | null;
  const cutoff = last ? last.version - 1 : head;
  const allRows: Array<{ table: string; row: PulledRow }> = [];
  for (const table of tables) {
    const sql = `SELECT id, profile, version, updated_at, deleted, field_times, ${TABLES[table].join(', ')} FROM ${table} WHERE version > ? AND version <= ?`;
    for (const row of stmt(db, sql).all(since, cutoff) as PulledRow[]) allRows.push({ table, row });
  }
  allRows.sort((a, b) => a.row.version - b.row.version);
  const changes = allRows.map(({ table, row }) => pulledChange(table, row));
  const maxVersion = changes.at(-1)?.version ?? since;
  const hasMore = Boolean(last);

  return { version: maxVersion, changes, hasMore };
}
