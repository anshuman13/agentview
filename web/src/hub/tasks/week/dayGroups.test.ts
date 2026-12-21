import { expect, it } from 'bun:test';
import type { ItemRow } from '../../data/sync';
import { dayGroups } from './dayGroups';

const now = new Date(2026, 11, 3, 18, 10).getTime();
const row = (id: string, at: number | null, status = 'open') =>
  ({ id, profile: 'work', title: id, text: null, at, status, deleted: 0 }) as unknown as ItemRow;

it('puts an undated thread task in its source group only', () => {
  const ask = { ...row('a', null), group_name: '#general' } as ItemRow;
  const s = { today: [ask], later: [], overdue: [], doneToday: [] } as never;
  const { days } = dayGroups(s, now, false);
  expect(days.map((d) => d.key)).toEqual(['today', 'src:#general', 'nodate']);
  expect(days.flatMap((d) => d.rows.map((r) => r.id))).toEqual(['a']);
});
