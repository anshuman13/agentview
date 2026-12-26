import { dayStart } from '../../../shared/time.js';
import type { Database } from 'bun:sqlite';
import type { Profile } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { moved } from '../../../shared/tasks/moves.js';
import { STALE_ROLLS } from '../../../shared/tasks/rules.js';

// Open tasks from an earlier day move to today at the same time. Moves on weekdays count toward STALE_ROLLS; after that
// the task stays where it is, not confirmed, and both apps ask whether you still want to do it.
export function rollOver(db: Database, now = Date.now()) {
  const today = dayStart(now);
  const weekday = new Date(now).getDay() % 6 !== 0;
  const rows = db
    .prepare(
      "SELECT id, profile, at, rolls, rolled_from, moves, field_times FROM items WHERE deleted = 0 AND status = 'open' AND COALESCE(source, '') != 'calendar' AND at IS NOT NULL AND CAST(at AS INTEGER) < ?",
    )
    .all(today) as {
    id: string;
    profile: Profile;
    at: number | string;
    rolls: number | null;
    rolled_from: number | null;
    moves: string | null;
    field_times: string | null;
  }[];
  // A due time that is not a number, like '', counts as none.
  const due = rows.filter((r) => String(r.at).trim() !== '' && Number.isFinite(Number(r.at)));
  return applyChanges(
    db,
    due.map((r) => {
      const from = new Date(Number(r.at));
      const at = new Date(now).setHours(from.getHours(), from.getMinutes(), from.getSeconds(), 0);
      const rolls = (r.rolls ?? 0) + (weekday ? 1 : 0);
      const stored = JSON.parse(r.field_times ?? '{}') as Record<string, number>;
      const after = {
        ...Object.fromEntries(['at', 'rolls', 'rolled_from'].map((f) => [f, (stored[f] ?? 0) + 1])),
        ...(rolls >= STALE_ROLLS && { status: now }),
      };
      return {
        table: 'items',
        id: r.id,
        profile: r.profile,
        updated_at: now,
        field_times: after,
        fields: {
          at,
          rolls,
          rolled_from: r.rolled_from ?? Number(r.at),
          moves: JSON.stringify(moved(r, at, 'mekk', now)),
          ...(rolls >= STALE_ROLLS && { status: 'suggested' }),
        },
      };
    }),
  ).applied;
}
