// Meeting actions nobody took, one group per meeting for the Tasks Unassigned section (Android UnassignedLogic.kt).
export type UnassignedRow = { key: string; meeting: string | null; status: string | null };
export type UnassignedMeeting = { key: string; title: string | null; starts_at: number | null };
export type UnassignedGroup = { meeting: string | null; title: string | null; at: number | null; keys: string[]; old: boolean };

const WEEK = 7 * 86_400_000;

// Newest meeting first, rows in input order inside a group; rows whose meeting is missing go in a last group.
// A group is old when its meeting started more than 7 days before now; the missing-meeting group is old.
export function unassignedGroups(rows: UnassignedRow[], meetings: UnassignedMeeting[], now: number): UnassignedGroup[] {
  const byKey = new Map(meetings.map((m) => [m.key, m]));
  const groups = new Map<string, UnassignedGroup>();
  const lost: string[] = [];
  for (const r of rows) {
    if (r.status !== 'unassigned') continue;
    const m = r.meeting == null ? undefined : byKey.get(r.meeting);
    if (!m) { lost.push(r.key); continue; }
    let g = groups.get(m.key);
    if (!g) groups.set(m.key, g = { meeting: m.key, title: m.title, at: m.starts_at, keys: [], old: m.starts_at != null && m.starts_at < now - WEEK });
    g.keys.push(r.key);
  }
  const out = [...groups.values()].sort((a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity));
  if (lost.length) out.push({ meeting: null, title: null, at: null, keys: lost, old: true });
  return out;
}
