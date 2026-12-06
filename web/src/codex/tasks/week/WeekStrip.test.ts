import { expect, it } from 'bun:test';
import type { ItemRow } from '../../data/sync';
import { dayGroups } from './dayGroups';
import { cellText, stripTarget } from './WeekStrip';

const now = new Date(2026, 11, 3, 18, 10).getTime();
const day = (n: number) => new Date(2026, 11, 3 + n).getTime();
const row = (id: string, at: number | null) =>
  ({ id, profile: 'work', title: id, text: null, at, status: 'open', deleted: 0 }) as unknown as ItemRow;

it('names the first cell Today and the rest by short weekday over the date', () => {
  expect(cellText({ day: day(0), tasks: 0, meetings: 0 }, 0)).toEqual({ weekday: 'Today', date: 3 });
  const fri = cellText({ day: day(1), tasks: 2, meetings: 1 }, 1);
  expect(fri.date).toBe(4);
  expect(fri.weekday).toBe(new Date(day(1)).toLocaleDateString([], { weekday: 'short' }));
});

it('scrolls to the day group, else the next group after it, else No date', () => {
  const s = {
    today: [row('t', day(0) + 9 * 3600_000), row('u', null)],
    later: [row('l', day(3) + 3600_000)],
    overdue: [],
    doneToday: [],
  } as never;
  const { days } = dayGroups(s, now, false);
  expect(stripTarget(days, day(0))).toBe('today');
  expect(stripTarget(days, day(1))).toBe(String(day(3)));
  expect(stripTarget(days, day(3))).toBe(String(day(3)));
  expect(stripTarget(days, day(5))).toBe('nodate');
  const none = dayGroups({ today: [], later: [], overdue: [], doneToday: [] } as never, now, false).days;
  expect(stripTarget(none, day(2))).toBeUndefined();
});
