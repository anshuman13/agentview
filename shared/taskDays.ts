// The Tasks list group of an open task, shared by web (tasks/dayGroups.ts) and Android (CodexTasks.kt); tested from shared/fixtures/task-days.json.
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
