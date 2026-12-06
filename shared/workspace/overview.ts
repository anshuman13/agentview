// Overview rules shared by web and Android (codex/overview/OverviewLogic.kt), over plain rows; tested from shared/fixtures.
export type PlainRow = {
  key: string;
  at: number | null;
  ends_at?: number | null;
  status?: string | null;
  rank?: number | null;
};
export type UpNextPick = { meeting: string | null; task: string | null; lead: 'meeting' | 'task' | 'undated' | null };

const SOON = 60 * 60000;
const SLOT_HOUR = 9;

// True when a due time has a time of day; 09:00 sharp is how a date-only due is stored.
export const hasTime = (at: number | null) =>
  at != null && (new Date(at).getHours() !== SLOT_HOUR || new Date(at).getMinutes() !== 0);

// Up next: the next meeting today that has not ended leads when it is live or starts within 60 minutes; otherwise the
// first open task due today with a time at or after now leads and the meeting follows. With no timed task left, the first
// undated open task in input order takes the task's place. Date-only and overdue tasks never show.
export function upNext(meetings: PlainRow[], tasks: PlainRow[], now: number): UpNextPick {
  const open = tasks.filter((t) => (t.status ?? 'open') === 'open');
  const meeting = meetings
    .filter((m) => m.at != null && (m.ends_at ?? m.at) > now)
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))[0];
  const timed = open.filter((t) => hasTime(t.at) && (t.at ?? 0) >= now).sort((a, b) => (a.at ?? 0) - (b.at ?? 0))[0];
  const task = timed ?? open.find((t) => t.at == null);
  const lead =
    meeting && ((meeting.at ?? 0) - now <= SOON || !task) ? 'meeting' : timed ? 'task' : task ? 'undated' : null;
  return { meeting: meeting?.key ?? null, task: task?.key ?? null, lead };
}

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

export type NeedsPick = { keys: string[]; total: number };
export const NEEDS_SHOWN = 3;

// A phone narrower than 600 (CSS px on web, dp on Android) shows 2 Needs you rows, so Today's header stays on the first screen.
export const needsCap = (width: number) => (width < 600 ? 2 : NEEDS_SHOWN);

// Needs you on Overview: meetings that just ended first, then the Needs you list in its rank order, then the Reply queue
// in queue order, capped; total counts every row so "Show all N" matches the sheet.
export function needsPreview(
  needs: { key: string; kind: string }[],
  queue: { key: string }[],
  cap = NEEDS_SHOWN,
): NeedsPick {
  const ended = needs.filter((n) => n.kind === 'justEnded');
  const keys = [...ended, ...needs.filter((n) => n.kind !== 'justEnded'), ...queue].map((r) => r.key);
  return { keys: keys.slice(0, cap), total: keys.length };
}

export type NeedAction = 'runAgain' | 'followUp' | 'dismiss';
const NEED_ACTIONS: Record<string, NeedAction> = { failedJob: 'runAgain', justEnded: 'followUp', dm: 'dismiss' };

// The one safe action a Needs you preview row shows inline; any other kind, a new one or a reply-queue ask has none.
export const needAction = (kind: string | null): NeedAction | null => (kind != null && NEED_ACTIONS[kind]) || null;

// An Up next ask gets an inline Send only when the reply queue would label it Send: Slack, a ready draft, not needs-you.
export const askAction = (row: {
  source?: string | null;
  draft?: string | null;
  tags?: string | null;
}): 'send' | null =>
  row.source === 'slack' && row.draft?.trim() && !(row.tags ?? '').split(/\s+/).includes('needs-you') ? 'send' : null;

// The snack after a send, from the hub's result status.
export const sentText = (status: string) =>
  status === 'answered'
    ? 'Not sent: someone already answered in the thread'
    : status === 'changed'
      ? 'Not sent: the thread changed since the draft'
      : 'Reply sent';

export type UpNextRow = { kind: 'need'; key: string } | { kind: 'more'; count: number } | { kind: 'meeting' | 'task' };

// Overview Up next: the needsPreview rows first, "N more" past the cap, then the upNext meeting and task in lead order
// (task first when a task or undated task leads), each only when picked; count is the Needs you total.
export function upNextRows(
  needs: { key: string; kind: string }[],
  queue: { key: string }[],
  pick: UpNextPick,
  cap = NEEDS_SHOWN,
): { rows: UpNextRow[]; count: number } {
  const p = needsPreview(needs, queue, cap);
  const rows: UpNextRow[] = p.keys.map((key) => ({ kind: 'need', key }));
  if (p.total > p.keys.length) rows.push({ kind: 'more', count: p.total - p.keys.length });
  const meeting: UpNextRow[] = pick.meeting ? [{ kind: 'meeting' }] : [];
  const task: UpNextRow[] = pick.task ? [{ kind: 'task' }] : [];
  rows.push(...(pick.lead === 'task' || pick.lead === 'undated' ? [...task, ...meeting] : [...meeting, ...task]));
  return { rows, count: p.total };
}
