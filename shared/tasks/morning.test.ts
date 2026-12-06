import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { taskRows, morningLines, morningOpen, parseMorningRows, liveMorning } from './morning';

const fx = JSON.parse(readFileSync(new URL('../fixtures/morning-open.json', import.meta.url), 'utf8'));

for (const c of fx.cases)
  it(`morningOpen: ${c.name}`, () => expect(morningOpen(new Date(c.now), c.choice)).toBe(c.open));

it('turns brief rows into one line per topic, first item and how many more', () => {
  const rows = parseMorningRows(
    JSON.stringify([
      { section: 'tasks', title: 'Send invoice', meta: 'overdue' },
      { section: 'meetings', title: 'Standup', meta: '09:00-09:30' },
      { section: 'meetings', title: 'Review', meta: '13:00-14:00' },
      { section: 'plan', title: 'Free 7h30', meta: '' },
      { section: 'plan', title: '1 task at risk', meta: '' },
      { section: 'closed', title: 'Reply to Per', meta: 'Answered', item: 't1' },
      { section: 'closed', title: 'Send deck', meta: 'Sent', item: 't2' },
      { section: 'maybe', title: 'Book room', meta: 'Booked · https://x.slack.com/p1', item: 't3' },
    ]),
  );
  expect(morningLines(rows)).toEqual([
    { label: 'Meetings', text: 'Standup (09:00-09:30) and 1 more' },
    { label: 'Time', text: 'Free 7h30, 1 task at risk' },
    { label: 'Tasks', text: 'Send invoice (overdue)' },
  ]);
  expect(taskRows(rows, 'closed')).toEqual([
    { title: 'Reply to Per', meta: 'Answered', item: 't1' },
    { title: 'Send deck', meta: 'Sent', item: 't2' },
  ]);
  expect(taskRows(rows, 'maybe')).toEqual([
    { title: 'Book room', meta: 'Booked · https://x.slack.com/p1', item: 't3' },
  ]);
  expect(parseMorningRows('nope')).toEqual([]);
});

it('keeps the meeting id on a meetings row', () => {
  expect(
    parseMorningRows(
      JSON.stringify([{ section: 'meetings', title: 'Standup', meta: '09:00-09:30', meeting: 'm1', item: '' }]),
    ),
  ).toEqual([{ section: 'meetings', title: 'Standup', meta: '09:00-09:30', meeting: 'm1' }]);
});

const live = JSON.parse(readFileSync(new URL('../fixtures/morning-live.json', import.meta.url), 'utf8'));
const at = (s: string | null) => (s ? new Date(s).getTime() : null);
for (const c of live.cases) {
  it(`liveMorning: ${c.name}`, () => {
    const meetings = c.meetings.map((m: { starts_at: string; ends_at: string | null }) => ({
      ...m,
      starts_at: at(m.starts_at),
      ends_at: at(m.ends_at),
    }));
    expect(liveMorning(parseMorningRows(JSON.stringify(c.rows)), c.items, meetings, at(c.now) ?? 0)).toEqual(c.out);
  });
}
