import { expect, it } from 'bun:test';
import { openDb } from '../core/db.js';
import { dueReminders } from './remind.js';
import { heldDue, meetingAt, pushOrHold } from '../slack/hold.js';

it('reminds before a meeting and about its actions once the transcript is read', () => {
  const db = openDb(':memory:');
  const now = 1_000_000_000;
  const meeting = db.prepare(
    "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at, people) VALUES (?, 'work', 1, 0, ?, ?, ?, ?)",
  );
  meeting.run('a', 'Planning', now - 2 * 3600_000, now - 3600_000, 'Kim');
  meeting.run('b', 'Planning', now + 5 * 60_000, now + 3600_000, 'Kim');
  const item = db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, meeting_id, title, source, status) VALUES (?, 'work', 1, 0, 'a', ?, 'action', ?)",
  );
  item.run('x', 'Send the notes', 'open');
  expect(dueReminders(db, now).map((r) => r.title)).toEqual(['Planning in 5 min']);
  item.run('y', 'Book the room', 'suggested');
  db.prepare(
    `UPDATE meetings SET transcript = 'done', field_times = '{"transcript":${now - 60_000}}' WHERE id = 'a'`,
  ).run();
  const due = dueReminders(db, now);
  expect(due.map((r) => r.title)).toEqual(['Planning in 5 min', '2 for you from Planning · 1 to confirm']);
  expect(due[0].body).toContain('Send the notes');
  expect(due.map((r) => r.target)).toEqual([
    { type: 'meeting', id: 'b', profile: 'work' },
    { type: 'meeting', id: 'a', profile: 'work' },
  ]);
  db.prepare("INSERT INTO meta (key, value) VALUES (?, '1')").run(`remind:${due[1].key}`);
  expect(dueReminders(db, now)).toHaveLength(1);
});

it('gives a meeting at 08:00 its heads-up at 08:01, once', () => {
  const db = openDb(':memory:');
  const start = new Date(2026, 9, 26, 8).getTime();
  db.prepare(
    "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at, calendar_url) VALUES ('a', 'work', 1, 0, 'Standup', ?, ?, 'https://cal.example/s')",
  ).run(start, start + 1800_000);
  const [r] = dueReminders(db, start + 60_000);
  expect(r.title).toBe('Standup starts now');
  db.prepare("INSERT INTO meta (key, value) VALUES (?, '1')").run(`remind:${r.key}`);
  expect(dueReminders(db, start + 120_000)).toHaveLength(0);
});

it('reminds about a task when it comes due', () => {
  const db = openDb(':memory:');
  const now = 1_000_000_000;
  const item = db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, title, source, status, at) VALUES (?, 'personal', 1, 0, ?, 'capture', ?, ?)",
  );
  item.run('a', 'Get burger buns', 'open', now - 60_000);
  item.run('b', 'Later', 'open', now + 60_000);
  item.run('c', 'Done already', 'done', now - 60_000);
  item.run('d', 'Long ago', 'open', now - 3 * 3600_000);
  db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, title, status, at) VALUES ('e', 'personal', 1, 0, 'No source', 'open', ?)",
  ).run(now - 60_000);
  expect(dueReminders(db, now)).toMatchObject([
    { title: '2 personal tasks due', target: { type: 'view', id: 'tasks' } },
  ]);
});

it('reminds early by the task remind minutes, and never at -1', () => {
  const db = openDb(':memory:');
  const now = new Date(2026, 9, 28, 10).getTime();
  const item = db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, title, source, status, at, remind) VALUES (?, 'personal', 1, 0, ?, 'capture', 'open', ?, ?)",
  );
  item.run('a', 'Early', now + 25 * 60_000, 30);
  item.run('b', 'Muted', now - 60_000, -1);
  item.run('c', 'Not yet', now + 40 * 60_000, 30);
  expect(dueReminders(db, now).map((r) => r.title)).toEqual(['Early']);
});

it('catches up a task that came due while the hub was down, once', () => {
  const db = openDb(':memory:');
  const now = 1_000_000_000;
  db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, title, source, status, at) VALUES ('a', 'personal', 1, 0, 'Missed', 'capture', 'open', ?)",
  ).run(now - 40 * 60_000);
  const [r] = dueReminders(db, now);
  expect(r.title).toBe('Missed');
  expect(r.target).toEqual({ type: 'task', id: 'a', profile: 'personal' });
  db.prepare("INSERT INTO meta (key, value) VALUES (?, '1')").run(`remind:${r.key}`);
  expect(dueReminders(db, now)).toHaveLength(0);
});

it('reminds once about a meeting in both calendars and keeps open actions to its profile', () => {
  const db = openDb(':memory:');
  const now = 1_000_000_000;
  const meeting = db.prepare(
    "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at, calendar_url) VALUES (?, ?, 1, 0, 'Sync', ?, ?, 'https://cal.example/e')",
  );
  meeting.run('cal:e', 'work', now + 5 * 60_000, now + 3600_000);
  meeting.run('cal:e', 'personal', now + 5 * 60_000, now + 3600_000);
  meeting.run('cal:old', 'personal', now - 7 * 86400_000, now - 7 * 86400_000 + 3600_000);
  db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, meeting_id, title, source, status) VALUES ('x', 'work', 1, 0, 'cal:old', 'Other profile', 'action', 'open')",
  ).run();
  const due = dueReminders(db, now);
  expect(due).toHaveLength(1);
  expect(due[0].body).toBe('');
});

it('holds urgent pushes during a meeting and combines them once it ends', async () => {
  const db = openDb(':memory:');
  const now = 1_000_000_000;
  const meeting = db.prepare(
    "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at) VALUES (?, 'work', 1, 0, ?, ?, ?)",
  );
  meeting.run('block:t1', 'Focus', now - 60_000, now + 3600_000);
  meeting.run('cal:day', 'Offsite', now - 3600_000, now + 23 * 3600_000);
  db.prepare(
    "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at, people) VALUES ('cal:focus', 'work', 1, 0, 'Focus: Write', ?, ?, '[]')",
  ).run(now - 60_000, now + 3600_000);
  expect(meetingAt(db, now)).toBeUndefined();
  meeting.run('cal:sync', 'Sync', now - 60_000, now + 1800_000);
  await pushOrHold(db, 'Kim: Review the plan', '#team', 'quote', '', '', now);
  await pushOrHold(db, 'Bo: Sign the form', 'Gmail', 'quote', '', '', now + 60_000);
  expect(heldDue(db, now + 120_000)).toBeNull();
  expect(heldDue(db, now + 1800_000)).toMatchObject({
    raw: 2,
    count: 2,
    title: '2 urgent while you were in Sync',
    body: '- Kim: Review the plan (#team)\n- Bo: Sign the form (Gmail)',
  });
});

it('sends tasks that fell due overnight with the first morning check', () => {
  const db = openDb(':memory:');
  const now = new Date(2026, 9, 30, 8, 30).getTime();
  const item = db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, title, source, status, at) VALUES (?, 'personal', 1, 0, ?, 'capture', 'open', ?)",
  );
  item.run('a', 'Evening', new Date(2026, 9, 29, 22, 0).getTime());
  item.run('b', 'Afternoon', new Date(2026, 9, 29, 16, 0).getTime());
  expect(dueReminders(db, now).map((r) => r.title)).toEqual(['Evening']);
});

it('catches up an evening task the midnight rollover moved to today', () => {
  const db = openDb(':memory:');
  const now = new Date(2026, 9, 30, 8, 30).getTime();
  db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, title, source, status, at, rolled_from) VALUES ('a', 'personal', 1, 0, 'Rolled', 'capture', 'open', ?, ?)",
  ).run(new Date(2026, 9, 30, 22, 0).getTime(), new Date(2026, 9, 29, 22, 0).getTime());
  expect(dueReminders(db, now).map((r) => r.title)).toEqual(['Rolled']);
});

it('sends meeting actions the next morning when the transcript landed in the quiet hours', () => {
  const db = openDb(':memory:');
  const landed = new Date(2026, 9, 29, 17, 45).getTime();
  db.prepare(
    "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at, transcript, field_times) VALUES ('a', 'work', 1, 0, 'Planning', ?, ?, 'done', ?)",
  ).run(landed - 7200_000, landed - 3600_000, JSON.stringify({ transcript: landed }));
  db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, meeting_id, title, source, status) VALUES ('x', 'work', 1, 0, 'a', 'Send the notes', 'action', 'open')",
  ).run();
  expect(dueReminders(db, new Date(2026, 9, 30, 8, 30).getTime()).map((r) => r.title)).toEqual([
    '1 for you from Planning',
  ]);
});
