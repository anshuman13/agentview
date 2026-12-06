import { expect, it } from 'bun:test';
import {
  actionBadge,
  assignChoices,
  cadenceOf,
  countdown,
  myActions,
  pageMeta,
  reviewKey,
  isSolo,
  meetingDays,
  meetingRowSearch,
  meetingState,
  nextInSeries,
  seriesPeople,
} from './meetings';
import type { Meeting } from '../../wiki/data/wiki';
import type { ItemRow } from '../../data/sync';

const DAY = 86400000;
const now = Date.UTC(2026, 9, 29, 12);
const meeting = (id: string, at: number, extra: Partial<Meeting> = {}) =>
  ({ id, profile: 'work', deleted: 0, title: 'Sync', starts_at: at, people: 'Ann, Bo', ...extra }) as Meeting;
const every = (gap: number, n = 4) => Array.from({ length: n }, (_, i) => meeting(`m${i}`, now - i * gap * DAY));

it('splits the list into today, the next 7 days and earlier', () => {
  const at = (d: number, h: number) => new Date(now).setHours(0, 0, 0, 0) + d * DAY + h * 3600_000;
  const days = meetingDays(
    [
      meeting('ended', at(0, 8), { title: 'A', ends_at: at(0, 9) }),
      meeting('overnight', at(-1, 23), { title: 'B', ends_at: now + 3600_000 }),
      meeting('tomorrow', at(1, 9), { title: 'C' }),
      meeting('day7', at(7, 9), { title: 'D' }),
      meeting('day8', at(8, 9), { title: 'E' }),
      meeting('before', at(-2, 9), { title: 'F' }),
      meeting('yesterday', at(-1, 9), { title: 'G' }),
    ],
    now,
  );
  expect(days.today.map((m) => m.id)).toEqual(['overnight', 'ended']);
  expect(days.week.map((m) => m.id)).toEqual(['tomorrow', 'day7']);
  expect(days.earlier.map((m) => m.id)).toEqual(['yesterday', 'before']);
});

it('names the median gap between occurrences', () => {
  expect([1, 7, 14, 30].map((g) => cadenceOf(every(g)))).toEqual(['Daily', 'Weekly', 'Every 2 weeks', 'Monthly']);
  expect([3, 4, 10, 11, 17, 25, 40].map((g) => cadenceOf(every(g)))).toEqual(Array(7).fill(null));
  expect(cadenceOf([meeting('a', now)])).toBeNull();
});

it('uses the median so one odd gap does not decide', () => {
  const days = [0, 7, 14, 21, 60];
  expect(cadenceOf(days.map((d, i) => meeting(`m${i}`, now - d * DAY)))).toBe('Weekly');
});

it('picks the earliest upcoming meeting of the series', () => {
  const meetings = [
    meeting('past', now - DAY),
    meeting('late', now + 7 * DAY),
    meeting('soon', now + DAY),
    meeting('gone', now + 0.5 * DAY, { deleted: 1 }),
    meeting('other-profile', now + 0.4 * DAY, { profile: 'personal' }),
    meeting('other-title', now + 0.3 * DAY, { title: 'Planning' }),
    meeting('single', now + 0.2 * DAY, { title: 'Offsite' }),
    meeting('no-guests-shared', now + 0.1 * DAY, { people: 'Cy, Di' }),
  ];
  expect(nextInSeries(meetings, 'work', 'sync', now)?.id).toBe('soon');
  expect(nextInSeries(meetings.slice(0, 1), 'work', 'sync', now)).toBeUndefined();
});

it('counts a person once across occurrences', () => {
  const members = [
    meeting('a', now, { people: 'Ann, Bo' }),
    meeting('b', now - DAY, { people: 'ann, Cy' }),
    meeting('c', now - 2 * DAY, { people: 'Bo' }),
  ];
  expect(seriesPeople(members)).toHaveLength(3);
  expect(seriesPeople([])).toEqual([]);
});

it('counts down to the start, then to the end while it runs', () => {
  const MIN = 60000;
  const m = meeting('c', now + 30 * MIN, { ends_at: now + 90 * MIN });
  expect(countdown(m, now)).toBe('Starts in 30 min');
  expect(countdown(m, now + 40 * MIN)).toBe('Ends in 50 min');
  expect(countdown(m, now - 95 * MIN)).toBe('Starts in 2h 5m');
  expect(countdown(m, now - 30 * MIN + 1)).toBe('Starts in 1h');
  expect(countdown(m, now + 30 * MIN - 30000)).toBe('Starts now');
  expect(countdown(m, now + 90 * MIN - 30000)).toBe('Ends in 1 min');
  expect(countdown(m, now + 90 * MIN)).toBeNull();
  expect(countdown(meeting('d', now), now + MIN)).toBeNull();
});

it('treats an attendee-less calendar meeting as solo and past ones as manual', () => {
  const solo = meeting('cal:a', now, { people: '[]', ends_at: now + DAY / 24 });
  expect(isSolo(solo)).toBe(true);
  expect(isSolo(meeting('cal:b', now))).toBe(false);
  expect(isSolo(meeting('local', now, { people: '[]' }))).toBe(false);
  expect(isSolo(meeting('cal:c', now, { people: null }))).toBe(false);
  expect(meetingState(solo, now - DAY)).toBe('upcoming');
  expect(meetingState(solo, now + 60000)).toBe('live');
  expect(meetingState(solo, now + DAY)).toBe('manual');
  expect(meetingState(meeting('cal:b', now, { ends_at: now + 1 }), now + DAY)).toBe('waiting');
});

it('meetingRowSearch marks plain words and opens transcript rows at the query', () => {
  const m = { profile: 'work', id: 'm1', title: 'Budget sync' } as Meeting;
  expect(meetingRowSearch(m, 'budget #x', 'the budget is set')).toEqual({
    titleHits: [0, 1, 2, 3, 4, 5],
    saidHits: [4, 5, 6, 7, 8, 9],
    openAt: 'budget',
  });
  expect(meetingRowSearch(m, 'budget').openAt).toBe('');
  expect(meetingRowSearch(m, '', 'text')).toEqual({ titleHits: [], saidHits: [], openAt: '' });
});

const act = (id: string, status: string, updated_at: number, extra: Partial<ItemRow> = {}) =>
  ({ id, profile: 'work', status, updated_at, ...extra }) as ItemRow;

it('lists my actions open first, then done, each oldest change first', () => {
  const rows = [
    act('d1', 'done', 1),
    act('o2', 'open', 5),
    act('s', 'suggested', 0),
    act('o1', 'open', 2),
    act('x', 'dismissed', 0),
  ];
  expect(myActions(rows).map((r) => r.id)).toEqual(['o1', 'o2', 'd1']);
});

it('builds the page meta line, time only for an event', () => {
  const m = meeting('m', now, { ends_at: now + 1800000, room: 'Oslo', recorded_ms: 1500000 });
  const meta = pageMeta(m, false);
  expect(meta.endsWith(' · Oslo · 2 people · Recorded 25 min')).toBe(true);
  expect(pageMeta(m, true)).toBe(meta.split(' · ')[0]);
  expect(pageMeta(meeting('n', 0, { starts_at: null, people: 'Ann' }), false)).toBe('1 person');
});

it('badges actions by status and time', () => {
  expect(actionBadge(act('a', 'suggested', 0), now)).toEqual({ status: 'waiting', label: 'To review' });
  expect(actionBadge(act('a', 'open', 0, { at: now - 1 }), now)).toEqual({ status: 'late', label: 'Overdue' });
  expect(actionBadge(act('a', 'open', 0, { at: now + 1 }), now)).toBeNull();
  expect(actionBadge(act('a', 'done', 0, { at: now - 1 }), now)).toEqual({ status: 'done' });
  expect(actionBadge(act('a', 'dismissed', 0), now)).toBeNull();
});

it('puts an outside assignee first among the choices', () => {
  expect(assignChoices(null, ['Ann'])).toEqual(['Ann']);
  expect(assignChoices('Ann', ['Ann', 'Bo'])).toEqual(['Ann', 'Bo']);
  expect(assignChoices('Cy', ['Ann'])).toEqual(['Cy', 'Ann']);
});

it('maps review keys', () => {
  expect(['j', 'ArrowDown', 'k', 'ArrowUp', 'y', 'Enter', 'n', 'Delete', 'Backspace', 'x'].map(reviewKey)).toEqual([
    'next',
    'next',
    'prev',
    'prev',
    'accept',
    'accept',
    'dismiss',
    'dismiss',
    'dismiss',
    null,
  ]);
});
