import type { Patch } from '../data/store';
import type { ItemRow } from '../data/sync';
import type { Drop } from '../gestures/drag';
import { moveTo } from './week/days';

import { UNROLL, type useActions } from './Task';
import type { Day } from './TaskGroup';
import { toast } from '../../ui';

type Act = ReturnType<typeof useActions>;

const sameRow = (a: ItemRow, b: ItemRow) => a.profile === b.profile && a.id === b.id;

// Dropping sets the order of the day's rows and moves the task to that day.
export function dropRow(act: Act, days: Day[], startOfDay: number, row: ItemRow, d: Drop) {
  const target = days.find((x) => x.key === d.section);
  if (!target || (target.day == null && target.key !== 'nodate')) return;
  const order = target.rows.filter((r) => !sameRow(r, row));
  order.splice(d.index, 0, row);
  const at = target.day == null ? (row.at == null ? undefined : null) : moveTo(row, target.day);
  order.forEach((r, i) => {
    const patch: Patch = r.rank === i + 1 ? {} : { rank: i + 1 };
    if (sameRow(r, row) && at !== undefined) Object.assign(patch, { at }, UNROLL);
    if (Object.keys(patch).length) act.edit(r, patch);
  });
  if (at !== undefined) movedSnack(act, row, target.label);
}

const movedSnack = (act: Act, row: ItemRow, label: string) =>
  toast(`Moved to ${label}`, {
    undo: () => act.edit(row, { at: row.at, rank: row.rank, rolls: row.rolls, rolled_from: row.rolled_from }),
  });

// A drop on a week strip day moves the task to that day and keeps its rank.
export function dropOnDay(act: Act, row: ItemRow, day: number, label: string) {
  const at = moveTo(row, day);
  if (at === undefined) return;
  act.edit(row, { at, ...UNROLL });
  movedSnack(act, row, label);
}

// Overdue tasks move to today at the same time of day, with one undo for all of them.
export function moveOverdue(act: Act, overdue: ItemRow[], startOfDay: number) {
  const moved = overdue.map((r) => ({
    r,
    before: { at: r.at, rolls: r.rolls, rolled_from: r.rolled_from } as Patch,
    at: moveTo(r, startOfDay),
  }));
  for (const m of moved) if (m.at !== undefined) act.edit(m.r, { at: m.at, ...UNROLL });
  toast(`Moved ${moved.length} to Today`, { undo: () => moved.forEach((m) => act.edit(m.r, m.before)) });
}
