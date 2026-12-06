import { afterEach, beforeEach, expect, it, vi } from 'bun:test';
import { readFileSync } from 'node:fs';
import { askText, guessProfile, meetingAskText } from './ask';
import type { ItemRow } from '../../data/sync';
import type { Meeting } from '../../wiki/data/wiki';
import { setSystemTime } from '../../../../../testing';

const PARAGRAPH =
  '\nRead these events in Calendar for location and notes. Then use Calendar, Gmail and web search to suggest concrete alternatives near where I am, each with opening hours and travel time. Change the calendar only after I confirm.';
const at = (days: number, h: number, m = 0) => new Date(2026, 10, 10 + days, h, m).getTime();
const meeting = (id: string, startsAt: number | null, extra: Partial<Meeting> = {}) =>
  ({
    id,
    profile: 'personal',
    deleted: 0,
    state: 'live',
    title: id,
    starts_at: startsAt,
    others: null,
    links: null,
    ...extra,
  }) as Meeting;
const item = {
  id: 'i1',
  profile: 'work',
  deleted: 0,
  status: 'open',
  title: 'Ship it',
  at: null,
  source: null,
  source_url: null,
  text: null,
} as unknown as ItemRow;

beforeEach(() => {
  vi.useFakeTimers();
  setSystemTime(new Date(2026, 10, 10, 12));
});
afterEach(() => {
  vi.useRealTimers();
  setSystemTime();
});

it('keeps the work text free of plan context', () => {
  const others = meeting('sync', at(-1, 10), {
    profile: 'work',
    others: JSON.stringify([{ who: 'Kim', what: 'send the deck' }]),
  });
  const out = askText('what next', 'work', [item], undefined, [others]);
  expect(out).toContain('My open items in Codex:');
  expect(out).toContain('What others took on in recent meetings:');
  expect(out).toContain('Kim: send the deck');
  expect(out).toContain('Use my Slack, Calendar, Gmail and Linear connectors when the question needs them.');
  for (const word of ['web search', 'opening hours', 'travel time', 'confirm', 'personal meetings'])
    expect(out).not.toContain(word);
});

it('names a task without a title by its shown title', () => {
  const noTitle = { ...item, title: null, text: 'Draft the Q3 memo\nfor Kim' } as ItemRow;
  const blank = { ...item, id: 'i2', title: '  ', text: null } as ItemRow;
  const out = askText('what next', 'work', [noTitle, blank]);
  expect(out).toContain('- [work] Draft the Q3 memo');
  expect(out).toContain('- [work] Untitled');
  expect(out).not.toContain('(untitled)');
});

it('lists personal meetings from today to the end of today+3 in start order', () => {
  const meetings = [
    meeting('late', at(3, 23)),
    meeting('earlier-today', at(0, 8)),
    meeting('tomorrow', at(1, 9, 30)),
    meeting('too-far', at(4, 0)),
    meeting('work', at(1, 10), { profile: 'work' }),
    meeting('deleted', at(1, 11), { deleted: 1 }),
    meeting('no-start', null),
  ];
  const out = askText('plans?', 'personal', [item], undefined, meetings);
  const plans = out.split('\n').filter((l) => l.startsWith('- ') && / \d\d:\d\d /.test(l));
  expect(plans.map((l) => l.split(' ').pop())).toEqual(['earlier-today', 'tomorrow', 'late']);
  expect(plans[0]).toMatch(/ 08:00 earlier-today$/);
  expect(plans[2]).toMatch(/ 23:00 late$/);
  expect(out).toContain('My personal meetings, today and the next 3 days:');
  expect(out).toContain('My open items in Codex:');
  expect(out).not.toContain('others took on');
  expect(out).not.toContain('Linear');
  expect(out.endsWith(PARAGRAPH)).toBe(true);
  for (const word of ['Calendar', 'Gmail', 'web search', 'opening hours', 'travel time', 'confirm'])
    expect(out).toContain(word);
});

it('says so when no personal meeting is in the window', () => {
  const out = askText('plans?', 'personal', [], undefined, [meeting('too-far', at(4, 9))]);
  expect(out).toContain('No personal meetings in the next 3 days.\n' + PARAGRAPH);
});

it('guesses personal for travel and words from personal events, work for work words', () => {
  const now = at(0, 10);
  expect(guessProfile('Eurostar tomorrow worth upgrading', [], 'work', now)).toBe('personal');
  expect(guessProfile('what time is the louvre visit', [meeting('Louvre visit', at(1, 10))], 'work', now)).toBe(
    'personal',
  );
  expect(guessProfile('summarise the slack thread on oncall', [], 'personal', now)).toBe('work');
  expect(
    guessProfile('prep for the rollout', [meeting('Claude rollout', at(1, 9), { profile: 'work' })], 'personal', now),
  ).toBe('work');
  expect(guessProfile('what next', [], 'personal', now)).toBe('personal');
});

type AskCase = {
  name: string;
  question: string;
  meeting: Partial<Meeting>;
  actions: { title: string; status: string }[];
  expected: string;
};
for (const c of JSON.parse(
  readFileSync(new URL('../../../../../shared/fixtures/meeting-ask-text.json', import.meta.url), 'utf8'),
) as AskCase[]) {
  it(`meetingAskText: ${c.name}`, () =>
    expect(meetingAskText(c.question, meeting('m', null, c.meeting), c.actions as unknown as ItemRow[])).toBe(
      c.expected,
    ));
}

it('lists a text-only action by its shown title', () => {
  const out = meetingAskText('q', meeting('m', null), [
    { status: 'open', title: null, text: 'Send the deck\nto Ada' },
  ] as unknown as ItemRow[]);
  expect(out).toContain('- [open] Send the deck');
  expect(out).not.toContain('null');
});

it('tells the work chat to leave private questions alone', () => {
  expect(askText('x', 'work', [])).toContain('it belongs in Personal');
});
