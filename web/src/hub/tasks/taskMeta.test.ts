import { describe, expect, it } from 'bun:test';
import type { ItemRow } from '../data/sync';
import type { Meeting } from '../wiki/data/wiki';
import { dueText, meetingTitles, taskMetaParts, taskRowState } from './taskMeta';

const meeting = (id: string, title: string | null) =>
  ({ id, profile: 'work', deleted: 0, state: 'live', title }) as unknown as Meeting;

describe('meetingTitles', () => {
  it('names an untitled live meeting Untitled and gives nothing for an unknown one', () => {
    const titles = meetingTitles([meeting('a', null), meeting('b', '  '), meeting('c', 'Sync')]);
    expect(titles('work:a')).toBe('Untitled');
    expect(titles('work:b')).toBe('Untitled');
    expect(titles('work:c')).toBe('Sync');
    expect(titles('work:x')).toBeUndefined();
  });

  it('gives a task from an untitled meeting the origin Untitled', () => {
    const titles = meetingTitles([meeting('a', null)]);
    const row = {
      id: 't',
      profile: 'work',
      title: 'Send the deck',
      text: null,
      status: 'open',
      meeting_id: 'a',
      source: null,
      people: null,
    } as unknown as ItemRow;
    expect(taskMetaParts(row, titles).origin).toBe('Untitled');
  });
});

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

describe('dueText', () => {
  it('says days late, the day and time, or only an exact clock under its day', () => {
    expect(dueText(task({ at: at(2, 10) }), now)).toBe('3d late');
    expect(dueText(task({ at: at(5, 9) }), now, true)).toBeNull();
    expect(dueText(task({ at: at(5, 15, 30) }), now, true)).toBe('15:30');
    expect(dueText(task({ status: 'note', at: at(2, 10) }), now)).toBeNull();
    expect(dueText(task({}), now)).toBeNull();
  });
});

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

  it('picks the badge and swipes from status, Today lateness and selection', () => {
    expect(taskRowState(task({}), now, { today: { late: true } }).badge).toBe('late');
    expect(taskRowState(task({ status: 'suggested' }), now).badge).toBe('review');
    expect(taskRowState(task({ status: 'dismissed' }), now)).toMatchObject({
      isDone: true,
      pickable: false,
      swipe: 'delete',
    });
    expect(taskRowState(task({ status: 'note' }), now)).toMatchObject({
      isNote: true,
      pickable: false,
      swipe: 'delete',
    });
    expect(taskRowState(task({}), now, { picking: true }).swipe).toBe('pick');
  });
});
