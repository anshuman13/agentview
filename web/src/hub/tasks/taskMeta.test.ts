import { describe, expect, it } from 'bun:test';
import type { ItemRow } from '../data/sync';
import { taskRowState } from './taskMeta';

const task = (over: Partial<ItemRow>) =>
  ({
    id: 't',
    profile: 'work',
    title: 'Ship it',
    text: null,
    status: 'open',
    at: null,
    priority: 0,
    ...over,
  }) as unknown as ItemRow;
const now = new Date(2026, 11, 5, 14, 0).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();

describe('taskRowState', () => {
  it('gives an open late task the late class, full swipes and a snooze target after now', () => {
    const s = taskRowState(task({ at: at(2, 10) }), now);
    expect(s).toMatchObject({
      isDone: false,
      pickable: true,
      late: 3,
      due: '3d late',
      dueClass: 'as-due late',
      overdue: false,
      badge: null,
      swipe: 'full',
    });
    expect(s.later).toBeGreaterThan(now);
  });

  it('marks a past time today overdue and a later time today as today', () => {
    expect(taskRowState(task({ at: at(5, 11, 15) }), now, { inDay: true })).toMatchObject({
      dueClass: 'as-due late',
      overdue: true,
      late: 0,
    });
    expect(taskRowState(task({ at: at(5, 16, 15) }), now, { inDay: true })).toMatchObject({
      dueClass: 'as-due today',
      overdue: false,
    });
  });
});
