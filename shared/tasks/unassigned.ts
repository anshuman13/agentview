// Meeting actions nobody took, and the rule the hub uses to drop them.
export type UnassignedRow = {
  key: string;
  meeting: string | null;
  status: string | null;
  tags?: string | null;
  since?: number | null;
};
export type UnassignedMeeting = { key: string; title: string | null; starts_at: number | null };

import { DAY } from '../time.js';
export const DROP_DAYS = 14;
export const DROPPED = 'aged-out';
const FLOOR = 3 * DAY;

export const hasTag = (tags: string | null | undefined, tag: string) => (tags ?? '').split(' ').includes(tag);

// Unassigned rows the hub drops: unassigned for 3 days or more, not kept open, and anchored more than 14 days back.
// The anchor is the meeting's start, or the time the row became unassigned when there is no meeting start.
export function dropDue(rows: UnassignedRow[], meetings: UnassignedMeeting[], now: number): string[] {
  const byKey = new Map(meetings.map((m) => [m.key, m]));
  return rows
    .filter((r) => {
      if (r.status !== 'unassigned' || hasTag(r.tags, 'keep-open') || r.since == null || r.since > now - FLOOR)
        return false;
      const anchor = (r.meeting == null ? undefined : byKey.get(r.meeting))?.starts_at ?? r.since;
      return anchor < now - DROP_DAYS * DAY;
    })
    .map((r) => r.key);
}
