import { atTime, statusTime } from '../data/engine';
import type { ItemRow } from '../../data/sync';
import { dayLabel } from './days';
import type { useSplit } from '../split';
import type { Day } from '../TaskGroup';
import { taskDay } from '../../../../../shared/tasks/taskDays';
import { groupOrder } from '../../../../../shared/tasks/taskGroups';

// Rows keep the order they were dragged into; the rest follow by due time.
const ranked = (rs: ItemRow[]) =>
  [...rs].sort((a, b) => (a.rank ?? 1e15) - (b.rank ?? 1e15) || (atTime(a.at) ?? 0) - (atTime(b.at) ?? 0));
// A day's tasks sort by part of the day; tasks without a time come first.
const partOf = (r: ItemRow) => {
  const at = atTime(r.at);
  if (at == null) return 0;
  const h = new Date(at).getHours();
  return h < 12 ? 1 : h < 17 ? 2 : 3;
};

// Today holds what is due before midnight, then one group per source for undated tasks the hub added from a thread
// (shared/tasks/taskGroups.ts), later tasks by day, then Later, then No date for the other undated tasks.
export function dayGroups(s: ReturnType<typeof useSplit>, now: number, dragging: boolean) {
  const startOfDay = new Date(now).setHours(0, 0, 0, 0);
  const days: Day[] = [{ key: 'today', label: 'Today', day: startOfDay, rows: [] }];
  const nodate: Day = { key: 'nodate', label: 'No date', day: null, rows: [] };
  const sources = new Map<string, ItemRow[]>();
  for (const r of [...s.today, ...s.later]) {
    const at = atTime(r.at);
    const g = taskDay(at, now);
    const source = r.group_name?.trim();
    if (g === 'nodate' && source) {
      sources.set(source, [...(sources.get(source) ?? []), r]);
      continue;
    }
    if (g === 'nodate') {
      nodate.rows.push(r);
      continue;
    }
    const key = g === 'today' || g === 'overdue' ? 'today' : String(g);
    const d = days.find((x) => x.key === key);
    if (d) d.rows.push(r);
    else
      days.push({
        key,
        label: g === 'later' ? 'Later' : dayLabel(at!),
        day: g === 'later' ? null : (g as number),
        rows: [r],
      });
  }
  days.sort((a, b) => (a.day ?? Infinity) - (b.day ?? Infinity));
  for (const d of days) d.rows = d.day == null ? ranked(d.rows) : ranked(d.rows).sort((a, b) => partOf(a) - partOf(b));
  nodate.rows = ranked(nodate.rows);
  const tomorrow = new Date(now).setHours(24, 0, 0, 0);
  if (dragging && !days.some((d) => d.day === tomorrow))
    days.splice(1, 0, { key: String(tomorrow), label: 'Tomorrow', day: tomorrow, rows: [] });
  const bySource = groupOrder([...sources.keys()]).map((name) => ({
    key: `src:${name}`,
    label: name,
    day: null,
    rows: (sources.get(name) ?? []).sort((a, b) => statusTime(b) - statusTime(a)),
  }));
  days.splice(1, 0, ...bySource);
  days.push(nodate);
  return { days, dueToday: days[0].rows, nodate: nodate.rows, startOfDay };
}
