// The Tasks list group of an open task, shared by web (tasks/dayGroups.ts) and Android (CodexTasks.kt); tested from shared/fixtures/task-days.json.
import type { PlainRow } from './overview';

export const UPCOMING_DAYS = 7;

export type TaskDay = 'nodate' | 'overdue' | 'today' | 'later' | number;

// "nodate" without a due, "overdue" before today, "today", the day start for the next 7 days, then "later".
export function taskDay(at: number | null, now: number): TaskDay {
  if (at == null) return 'nodate';
  const start = new Date(now).setHours(0, 0, 0, 0);
  if (at < start) return 'overdue';
  if (at < new Date(now).setHours(24, 0, 0, 0)) return 'today';
  if (at >= new Date(now).setHours(24 * (UPCOMING_DAYS + 1), 0, 0, 0)) return 'later';
  return new Date(at).setHours(0, 0, 0, 0);
}

export type WeekCell = { day: number; tasks: number; meetings: number };

// Today then the next 6 days: open tasks whose taskDay is that day (overdue, undated and Later left out) and meetings starting that day.
export function weekStrip(tasks: PlainRow[], meetings: PlainRow[], now: number): WeekCell[] {
  const cells: WeekCell[] = [];
  for (let i = 0; i < 7; i++) cells.push({ day: new Date(now).setHours(24 * i, 0, 0, 0), tasks: 0, meetings: 0 });
  const today = cells[0].day;
  const cell = (start: number) => cells.find((c) => c.day === start);
  for (const t of tasks) {
    if ((t.status ?? 'open') !== 'open') continue;
    const d = taskDay(t.at, now);
    const c = d === 'today' ? cells[0] : typeof d === 'number' ? cell(d) : undefined;
    if (c) c.tasks++;
  }
  for (const m of meetings) {
    if (m.at == null || m.at < today) continue;
    const c = cell(new Date(m.at).setHours(0, 0, 0, 0));
    if (c) c.meetings++;
  }
  return cells;
}
