import type { Database } from 'bun:sqlite';
import { getMeta, setMeta, type Profile } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { DAY } from '../core/time.js';

export const MAX_CHECKS = 40;
export const AUTO_DONE = 'auto-done';
const SEEN = 'donecheck:seen';
// Rollover moves these every morning; they do not count as the user touching a task.
const ROLL_FIELDS = new Set(['at', 'rolls', 'rolled_from']);

export type CheckTask = { id: string; profile: Profile; title: string; text: string | null; source: string | null; source_url: string | null; status: string; tags: string | null; field_times: string | null };

const seenTimes = (db: Database) => JSON.parse(getMeta(db, SEEN) ?? '{}') as Record<string, number>;

export function markChecked(db: Database, ids: string[], now: number) {
  const seen = seenTimes(db);
  for (const id of ids) seen[id] = now;
  for (const [id, t] of Object.entries(seen)) if (t < now - 30 * DAY) delete seen[id];
  setMeta(db, SEEN, JSON.stringify(seen));
}

// Open and suggested tasks of every source but calendar and points that nobody touched in the last day, oldest check first.
export function pickTasks(db: Database, profile: Profile, now: number, max = MAX_CHECKS): CheckTask[] {
  const rows = db.prepare("SELECT id, profile, title, text, source, source_url, status, tags, field_times FROM items WHERE profile = ? AND deleted = 0 AND status IN ('open', 'suggested') AND COALESCE(source, '') NOT IN ('calendar', 'points')").all(profile) as CheckTask[];
  const touched = (r: CheckTask) => Math.max(0, ...Object.entries(JSON.parse(r.field_times ?? '{}') as Record<string, number>).filter(([f]) => !ROLL_FIELDS.has(f)).map(([, t]) => t));
  const seen = seenTimes(db);
  return rows.filter((r) => touched(r) < now - DAY).sort((a, b) => (seen[a.id] ?? 0) - (seen[b.id] ?? 0)).slice(0, max);
}

// Open becomes done and suggested dismissed, with the reason and evidence on the task and the auto-done tag.
export function closeTask(db: Database, task: CheckTask, reason: string, url: string, now: number) {
  const tags = [...new Set([...(task.tags ?? '').split(' ').filter(Boolean), AUTO_DONE])].join(' ');
  const note = `Closed by the done check: ${reason} ${url}`;
  applyChanges(db, [{ table: 'items', id: task.id, profile: task.profile, updated_at: now, fields: { status: task.status === 'open' ? 'done' : 'dismissed', text: task.text?.trim() ? `${task.text.trim()}\n\n${note}` : note, tags } }]);
}

// Closes, without a model call, the tasks whose source or text holds a PR URL the auto-merge merged. Returns the rest.
export function closeShipped(db: Database, tasks: CheckTask[], now: number) {
  const prs = new Map<string, { title: string; url: string }[]>();
  const shipped = (p: Profile) => prs.get(p) ?? prs.set(p, db.prepare('SELECT title, url FROM shipped_prs WHERE profile = ?').all(p) as { title: string; url: string }[]).get(p)!;
  const rest: CheckTask[] = [];
  for (const t of tasks) {
    const hay = `${t.source_url ?? ''} ${t.text ?? ''}`;
    const pr = shipped(t.profile).find((p) => new RegExp(`${p.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(hay));
    if (pr) {
      closeTask(db, t, `PR merged: ${pr.title}`, pr.url, now);
      markChecked(db, [t.id], now);
    } else rest.push(t);
  }
  return rest;
}
