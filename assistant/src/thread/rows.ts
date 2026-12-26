import type { Database } from 'bun:sqlite';
import { stmt, type Profile } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { DAY } from '../../../shared/time.js';

const KEEP_DAYS = 90;
const HISTORY_ROWS = 6;
const HISTORY_CHARS = 12_000;

export type Question = {
  id: string;
  profile: Profile;
  text: string;
  at: number;
  state: string;
  tries: number | null;
};

type Fields = Record<string, string | number | null>;

export const stateOf = (db: Database, profile: Profile, id: string) =>
  (
    stmt(db, 'SELECT state FROM thread WHERE profile = ? AND id = ? AND deleted = 0').get(profile, id) as {
      state: string | null;
    } | null
  )?.state ?? null;

// The oldest question that waits. One still marked answering was cut off, since a profile answers one at a time.
export const nextQuestion = (db: Database, profile: Profile) =>
  stmt(
    db,
    "SELECT id, profile, text, COALESCE(at, updated_at) AS at, state, tries FROM thread WHERE profile = ? AND deleted = 0 AND kind = 'question' AND state IN ('asked', 'answering') AND TRIM(COALESCE(text, '')) != '' ORDER BY at, id LIMIT 1",
  ).get(profile) as Question | null;

const OPEN = ['asked', 'answering', 'waiting'];

// Each field is timed after the value it replaces. A state that Stop can follow is timed just after the one before and
// not at the hub's clock, so a Stop from a phone whose clock is behind still wins over it. Gone false brings a deleted
// row back.
export function saveRow(
  db: Database,
  row: { id: string; profile: Profile },
  fields: Fields,
  now: number,
  gone?: boolean,
) {
  const stored = stmt(db, 'SELECT field_times FROM thread WHERE profile = ? AND id = ?').get(row.profile, row.id) as {
    field_times: string;
  } | null;
  const times: Record<string, number> = JSON.parse(stored?.field_times ?? '{}');
  const after = (field: string, t: number) => Math.max(t, (times[field] ?? 0) + 1);
  applyChanges(db, [
    {
      table: 'thread',
      id: row.id,
      profile: row.profile,
      updated_at: after('deleted', now),
      ...(gone !== undefined && { deleted: gone }),
      fields,
      field_times: Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [k, after(k, k === 'state' && OPEN.includes(String(v)) ? 0 : now)]),
      ),
    },
  ]);
}

export type Exchange = { text: string; answer: string };

export function history(db: Database, row: Question, now: number): Exchange[] {
  const rows = stmt(
    db,
    "SELECT text, answer FROM thread WHERE profile = ? AND id != ? AND deleted = 0 AND ((kind IN ('question', 'job') AND state = 'done') OR kind = 'routine') AND text IS NOT NULL AND answer IS NOT NULL AND at > ? AND at <= ? ORDER BY at DESC LIMIT ?",
  ).all(row.profile, row.id, now - DAY, row.at, HISTORY_ROWS) as Exchange[];
  let left = HISTORY_CHARS;
  const kept: Exchange[] = [];
  for (const r of rows) {
    const text = r.text.slice(0, left);
    const answer = r.answer.slice(0, left - text.length);
    if (!answer) break;
    left -= text.length + answer.length;
    kept.unshift({ text, answer });
  }
  return kept;
}

// What I told Mordin stays until I take it back. Rows stay behind as empty tombstones, so the phone hears of the delete.
export function pruneThread(db: Database, now: number) {
  const old = stmt(
    db,
    "SELECT id, profile FROM thread WHERE COALESCE(at, updated_at) < ? AND (kind != 'tell' OR state = 'stopped') AND (deleted = 0 OR text IS NOT NULL OR answer IS NOT NULL)",
  ).all(now - KEEP_DAYS * DAY) as { id: string; profile: Profile }[];
  for (const r of old) saveRow(db, r, { text: null, answer: null, sources: null, step: null, error: null }, now, true);
}
