// Overview rules shared by web and Android (codex/OverviewLogic.kt), over plain rows; tested from shared/fixtures.
export type PlainRow = { key: string; at: number | null; ends_at?: number | null; status?: string | null };
export type UpNextPick = { meeting: string | null; task: string | null; lead: 'meeting' | 'task' | null };

const SOON = 60 * 60000;

// Up next: the next meeting today that has not ended leads when it is live or starts within 60 minutes; otherwise the
// first open task due today with a time at or after now leads and the meeting follows. Undated and overdue tasks never show.
export function upNext(meetings: PlainRow[], tasks: PlainRow[], now: number): UpNextPick {
  const meeting = meetings.filter((m) => m.at != null && (m.ends_at ?? m.at) > now).sort((a, b) => a.at! - b.at!)[0];
  const task = tasks.filter((t) => (t.status ?? 'open') === 'open' && t.at != null && t.at >= now).sort((a, b) => a.at! - b.at!)[0];
  const lead = meeting && (meeting.at! - now <= SOON || !task) ? 'meeting' : task ? 'task' : null;
  return { meeting: meeting?.key ?? null, task: task?.key ?? null, lead };
}
