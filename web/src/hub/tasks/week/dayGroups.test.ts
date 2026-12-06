import { expect, it } from 'bun:test';
import type { ItemRow } from '../../data/sync';
import { dayGroups } from './dayGroups';
import { todayDone } from '../../overview/TodayList';

const now = new Date(2026, 11, 3, 18, 10).getTime();
const row = (id: string, at: number | null, status = 'open') =>
  ({ id, profile: 'work', title: id, text: null, at, status, deleted: 0 }) as unknown as ItemRow;

it('puts undated tasks in No date and leaves them out of the Today badge', () => {
  const undated = Array.from({ length: 6 }, (_, i) => row(`u${i}`, null));
  const today = row('t', new Date(2026, 11, 3, 9).getTime());
  const later = row('l', new Date(2026, 11, 6, 14).getTime());
  const done = Array.from({ length: 13 }, (_, i) => row(`d${i}`, null, 'done'));
  const s = { today: [...undated, today], later: [later], overdue: [], doneToday: done } as never;
  const { days, dueToday, nodate } = dayGroups(s, now, false);
  expect(days.map((d) => d.key)).toEqual(['today', String(new Date(2026, 11, 6).getTime()), 'nodate']);
  expect(days[0].rows.map((r) => r.id)).toEqual(['t']);
  expect(nodate.map((r) => r.id)).toEqual(undated.map((r) => r.id));
  expect(todayDone(done, [...dueToday, ...nodate], [])).toBe('13 of 14 done');
});

it('puts an undated thread task in its source group only', () => {
  const ask = { ...row('a', null), group_name: '#general' } as ItemRow;
  const s = { today: [ask], later: [], overdue: [], doneToday: [] } as never;
  const { days } = dayGroups(s, now, false);
  expect(days.map((d) => d.key)).toEqual(['today', 'src:#general', 'nodate']);
  expect(days.flatMap((d) => d.rows.map((r) => r.id))).toEqual(['a']);
});
