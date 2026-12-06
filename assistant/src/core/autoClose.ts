import type { Database } from 'bun:sqlite';
import { AUTO_DONE, KEEP_OPEN, KEEP_OPEN_DAYS, WAS_UNASSIGNED } from '../../../shared/build/autoDone.js';
import type { Profile } from './db.js';
import type { Change } from './sync.js';
import { DAY } from '../../../shared/time.js';

export type Closable = {
  id: string;
  profile: Profile;
  status: string;
  text: string | null;
  tags: string | null;
  field_times: string | null;
};

// A task the user reopened after Codex closed it (tag keep-open) is left alone for 14 days.
export function keptOpen(r: Pick<Closable, 'tags' | 'field_times'>, now: number) {
  const times = JSON.parse(r.field_times ?? '{}') as Record<string, number>;
  return (r.tags ?? '').split(' ').includes(KEEP_OPEN) && (times.tags ?? 0) > now - KEEP_OPEN_DAYS * DAY;
}

// Closes with the reason and evidence on the task and the auto-done tag, so the app shows "Closed by Codex" and Undo.
// The note is stamped just after the text's last change, not now, so a text edit typed offline before the close but
// synced after it still wins: the user loses the close note, never their own words.
export function closeChange(
  task: Closable,
  reason: string,
  url: string,
  now: number,
  status = task.status === 'open' ? 'done' : 'dismissed',
): Change {
  const tags = [
    ...new Set([
      ...(task.tags ?? '').split(' ').filter((t) => t && t !== KEEP_OPEN),
      AUTO_DONE,
      ...(task.status === 'unassigned' ? [WAS_UNASSIGNED] : []),
    ]),
  ].join(' ');
  const note = `Closed by the done check: ${reason} ${url}`.trim();
  return {
    table: 'items',
    id: task.id,
    profile: task.profile,
    updated_at: now,
    fields: { status, text: task.text?.trim() ? `${task.text.trim()}\n\n${note}` : note, tags },
    field_times: { text: Math.min(now, textTime(task) + 1) },
  };
}

const textTime = (task: Closable) => (JSON.parse(task.field_times ?? '{}') as Record<string, number>).text ?? 0;

export const closableRow = (db: Database) => {
  const q = db.prepare(
    'SELECT id, profile, status, text, tags, field_times FROM items WHERE profile = ? AND id = ? AND deleted = 0',
  );
  return (profile: Profile, id: string) => q.get(profile, id) as Closable | null;
};

// The Slack and Gmail scans close a task they saw answered or done as done; a kept-open one stays open.
export function autoClose(
  row: Closable | null,
  from: string[],
  reason: string,
  url: string,
  now: number,
): Change | null {
  if (!row || !from.includes(row.status) || keptOpen(row, now)) return null;
  return closeChange(row, reason, url, now, 'done');
}
