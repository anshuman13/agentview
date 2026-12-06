// Overview rules shared by web and Android (codex/overview/OverviewLogic.kt), over plain rows; tested from shared/fixtures.
export type PlainRow = {
  key: string;
  at: number | null;
  ends_at?: number | null;
  status?: string | null;
  rank?: number | null;
};
export type UpNextPick = { meeting: string | null; task: string | null; lead: 'meeting' | 'task' | 'undated' | null };

const SLOT_HOUR = 9;

// True when a due time has a time of day; 09:00 sharp is how a date-only due is stored.
export const hasTime = (at: number | null) =>
  at != null && (new Date(at).getHours() !== SLOT_HOUR || new Date(at).getMinutes() !== 0);

export type TodayEntry =
  | { kind: 'late' | 'meeting' | 'task'; key: string }
  | { kind: 'fold'; keys: string[] }
  | { kind: 'brief' }
  | { kind: 'more' | 'undated' | 'unassigned'; count: number };

export const TODAY_SHOWN = 7;
export const OVERDUE_FOLD = 3;

// Home Today: the unopened morning brief first, then overdue (three or more fold into one row), then today's meetings not
// yet ended and open timed tasks in time order, then open date-only tasks in input order, minus what pick names. Past 7
// rows the last is "N more in Tasks"; undated tasks and recent unassigned meeting actions are only counted, in that order.
export function todayRows(
  overdue: PlainRow[],
  meetings: PlainRow[],
  tasks: PlainRow[],
  pick: UpNextPick,
  now: number,
  unassigned = 0,
  brief = false,
): TodayEntry[] {
  const open = (r: PlainRow) => (r.status ?? 'open') === 'open';
  const late = overdue.filter(open);
  const head: TodayEntry[] =
    late.length >= OVERDUE_FOLD
      ? [{ kind: 'fold', keys: late.map((r) => r.key) }]
      : late.map((r) => ({ kind: 'late', key: r.key }));
  const rest = [
    ...meetings
      .filter((m) => m.at != null && m.key !== pick.meeting && (m.ends_at ?? m.at) > now)
      .map((m) => ({ kind: 'meeting' as const, key: m.key, at: m.at ?? 0 })),
    ...tasks
      .filter((t) => open(t) && hasTime(t.at) && t.key !== pick.task)
      .map((t) => ({ kind: 'task' as const, key: t.key, at: t.at ?? 0 })),
  ]
    .sort((a, b) => a.at - b.at)
    .map(({ kind, key }): TodayEntry => ({ kind, key }));
  const dateOnly = tasks
    .filter((t) => open(t) && t.at != null && !hasTime(t.at) && t.key !== pick.task)
    .map((t): TodayEntry => ({ kind: 'task', key: t.key }));
  const rows: TodayEntry[] = [...(brief ? [{ kind: 'brief' as const }] : []), ...head, ...rest, ...dateOnly];
  const out = rows.slice(0, TODAY_SHOWN);
  if (rows.length > TODAY_SHOWN) out.push({ kind: 'more', count: rows.length - TODAY_SHOWN });
  const undated = tasks.filter((t) => open(t) && t.at == null).length;
  if (undated) out.push({ kind: 'undated', count: undated });
  if (unassigned) out.push({ kind: 'unassigned', count: unassigned });
  return out;
}

// The snack after a send, from the hub's result status.
export const sentText = (status: string) =>
  status === 'answered'
    ? 'Not sent: someone already answered in the thread'
    : status === 'changed'
      ? 'Not sent: the thread changed since the draft'
      : 'Reply sent';
