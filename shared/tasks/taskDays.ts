import { dayStart } from '../time.js';
// The Tasks list group of an open task, shared by web (tasks/dayGroups.ts) and Android (CodexTasks.kt); tested from shared/fixtures/task-days.json.
import type { PlainRow } from '../workspace/overview';

export const UPCOMING_DAYS = 7;

export type TaskDay = 'nodate' | 'overdue' | 'today' | 'later' | number;

// "nodate" without a due, "overdue" before today, "today", the day start for the next 7 days, then "later".
export function taskDay(at: number | null, now: number): TaskDay {
  if (at == null) return 'nodate';
  const start = dayStart(now);
  if (at < start) return 'overdue';
  if (at < new Date(now).setHours(24, 0, 0, 0)) return 'today';
  if (at >= new Date(now).setHours(24 * (UPCOMING_DAYS + 1), 0, 0, 0)) return 'later';
  return dayStart(at);
}

export type BoardColumn = { day: number; tasks: string[]; meetings: string[] };
export type WeekBoard = { columns: BoardColumn[]; rest: { later: number; nodate: number } };

const byRank = (a: PlainRow, b: PlainRow) => (a.rank ?? 1e15) - (b.rank ?? 1e15) || (a.at ?? 0) - (b.at ?? 0);

// Open tasks split into overdue, one list per board day, and counts of later and undated ones.
function taskBuckets(tasks: PlainRow[], days: number[], now: number) {
  const late: PlainRow[] = [];
  const due: PlainRow[][] = days.map(() => []);
  const rest = { later: 0, nodate: 0 };
  for (const t of tasks) {
    if ((t.status ?? 'open') !== 'open') continue;
    const d = taskDay(t.at, now);
    if (d === 'overdue') late.push(t);
    else if (d === 'later' || d === 'nodate') rest[d]++;
    else due[d === 'today' ? 0 : days.indexOf(d)]?.push(t);
  }
  return { late, due, rest };
}

// Today then the next 6 days: overdue open tasks first in Today, then each day's open tasks in rank order, and meetings starting that day in start order.
export function weekBoard(tasks: PlainRow[], meetings: PlainRow[], now: number): WeekBoard {
  const days = Array.from({ length: 7 }, (_, i) => new Date(now).setHours(24 * i, 0, 0, 0));
  const { late, due, rest } = taskBuckets(tasks, days, now);
  const met: PlainRow[][] = days.map(() => []);
  for (const m of meetings) if (m.at != null && m.at >= days[0]) met[days.indexOf(dayStart(m.at))]?.push(m);
  const columns = days.map((day, i) => ({
    day,
    tasks: [...(i === 0 ? late.sort(byRank) : []), ...due[i].sort(byRank)].map((t) => t.key),
    meetings: met[i].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).map((m) => m.key),
  }));
  return { columns, rest };
}

export type WeekCell = { day: number; tasks: number; meetings: number };

// Today then the next 6 days: the board's columns as counts, overdue left out.
export function weekStrip(tasks: PlainRow[], meetings: PlainRow[], now: number): WeekCell[] {
  const open = tasks.filter((t) => taskDay(t.at, now) !== 'overdue');
  return weekBoard(open, meetings, now).columns.map((c) => ({
    day: c.day,
    tasks: c.tasks.length,
    meetings: c.meetings.length,
  }));
}
