import { expect, it } from 'bun:test';
import { openDb, setMeta } from '../core/db.js';
import { ymd } from '../../../shared/util.js';
import { ACCOUNT_OF } from '../calendar/calendar.js';
import type { pushNtfy } from '../../../shared/node/ntfy.js';
import { briefId, buildBrief, runBriefs, waitsForDoneCheck } from './brief.js';

const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
const MON = 2;

const doneChecked = (db: ReturnType<typeof openDb>, profile: string, t: number, result: 'ok' | 'failed' = 'ok') => {
  setMeta(db, `donecheck:${profile}:${ymd(t)}`, JSON.stringify({ tries: 1 }));
  setMeta(db, `scan:donecheck:${profile}`, JSON.stringify({ scan: `donecheck:${profile}`, [result]: t }));
};

function seed() {
  const db = openDb(':memory:');
  for (const profile of ['work', 'personal']) doneChecked(db, profile, at(MON, 7, 5));
  const meeting = db.prepare(
    "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at) VALUES (?, 'work', 1, 0, ?, ?, ?)",
  );
  meeting.run('a', 'Standup', at(MON, 9), at(MON, 9, 30));
  meeting.run('b', 'Review', at(MON, 13), at(MON, 14));
  meeting.run('fri', 'Planning', at(MON - 3, 10), at(MON - 3, 11));
  const item = db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, title, source, status, at, meeting_id) VALUES (?, 'work', 1, 0, ?, ?, ?, ?, ?)",
  );
  item.run('t1', 'Send report', 'capture', 'open', at(MON, 7), null);
  item.run('t2', 'Call bank', 'capture', 'open', at(MON, 15), null);
  item.run('t3', 'Tomorrow', 'capture', 'open', at(MON + 1, 9), null);
  item.run('s1', 'Check the numbers', 'slack', 'suggested', null, null);
  db.prepare('UPDATE items SET updated_at = ?, people = ? WHERE id = ?').run(at(MON - 3, 10), 'Per · #ai-help', 's1');
  item.run('said:s2', 'Send the slides', 'slack', 'suggested', null, null);
  item.run('x1', 'Share the plan', 'action', 'open', null, 'fri');
  item.run('x2', 'Done already', 'action', 'done', null, 'fri');
  return db;
}

it('lists meetings, free time, tasks, Slack asks, my promises and actions left from Friday', () => {
  const b = buildBrief(seed(), 'work', at(MON, 8));
  expect(b.title).toBe('Morning. 2 meetings and 2 tasks today, 1 needs you');
  expect(b.text.split('\n')).toEqual([
    'Meetings · 2',
    '09:00-09:30 Standup',
    '13:00-14:00 Review',
    'Free 7h30: 08:00-09:00, 09:30-13:00, 14:00-17:00',
    '',
    'Tasks · 2 due today, 1 undated, 1 overdue',
    '- Send report (overdue)',
    '- Call bank',
    '- Share the plan',
    '',
    'Waiting from yesterday or older · 1',
    '- Check the numbers (Per, 2 days)',
    '',
    'You said · 1',
    '- Send the slides',
    '',
    'Still open from last workday · 1',
    '- Share the plan (Planning)',
  ]);
  expect(buildBrief(seed(), 'personal', at(MON, 8)).empty).toBe(true);
});

it('lists tasks without a due time after dated ones and never marks them overdue', () => {
  const db = seed();
  const item = db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, title, source, status, at) VALUES (?, 'work', 1, 0, ?, 'capture', 'open', ?)",
  );
  item.run('n1', 'No date', null);
  item.run('n2', 'Empty date', '');
  const b = buildBrief(db, 'work', at(MON, 8));
  expect(b.title).toBe('Morning. 2 meetings and 2 tasks today, 1 needs you');
  expect(b.text).toContain('Tasks · 2 due today, 3 undated, 1 overdue');
  expect(b.text).toContain('- Call bank\n- Share the plan\n- No date\n- Empty date');
});

it('counts tasks this week that will not fit before they are due, leaving out blocked ones', () => {
  const db = seed();
  const item = db.prepare(
    "INSERT INTO items (id, profile, version, updated_at, title, source, status, at) VALUES (?, 'work', 1, 0, ?, 'capture', 'open', ?)",
  );
  item.run('big', 'Write the plan ~8h', at(MON + 1, 10));
  item.run('held', 'Draft memo ~8h', at(MON, 12));
  item.run('blank', 'Blank date ~8h', '');
  db.prepare(
    "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at) VALUES ('block:held', 'work', 1, 0, 'Focus: Draft memo', ?, ?)",
  ).run(at(MON, 10), at(MON, 11));
  const lines = buildBrief(db, 'work', at(MON, 8)).text.split('\n');
  expect(lines[lines.indexOf('At risk: 1 task') + 1]).toBe('- Write the plan ~8h');
});

it('counts free time by the minutes the clock shows', () => {
  expect(buildBrief(openDb(':memory:'), 'work', at(MON, 8) + 45_000).text).toContain('Free 9h: 08:00-17:00');
});

it('stores and pushes once per profile and weekday morning', async () => {
  const db = seed();
  const pushed: string[] = [];
  const extras: unknown[] = [];
  const push: typeof pushNtfy = async (title, _sub, _body, _url, _actions, extra) => {
    pushed.push(title);
    extras.push(extra);
    return true;
  };
  expect(await runBriefs(db, at(MON, 7, 59), push)).toEqual([]);
  expect(await runBriefs(db, at(MON, 8), push)).toEqual(['work']);
  expect(await runBriefs(db, at(MON, 8, 1), push)).toEqual([]);
  expect(pushed).toEqual(['Morning. 2 meetings and 2 tasks today, 1 needs you']);
  expect(extras).toEqual([{ kind: 'finished', target: { type: 'view', id: 'mordin' } }]);
  expect(db.prepare('SELECT profile, kind FROM briefs WHERE id = ?').all(briefId(at(MON, 8)))).toEqual([
    { profile: 'work', kind: 'morning' },
  ]);
  expect(await runBriefs(seed(), at(MON + 1, 17), push)).toEqual([]);
  expect(await runBriefs(seed(), at(MON - 2, 8), push)).toEqual([]);
});

it("waits for the day's done check until 09:00", async () => {
  const push = async () => true;
  const db = seed();
  db.prepare("DELETE FROM meta WHERE key LIKE '%donecheck:%'").run();
  expect(await runBriefs(db, at(MON, 8), push)).toEqual([]);
  setMeta(db, `donecheck:work:${ymd(at(MON, 8))}`, JSON.stringify({ tries: 1 }));
  setMeta(db, 'scan:donecheck:work', JSON.stringify({ scan: 'donecheck:work', ok: at(MON - 3, 9) }));
  expect(await runBriefs(db, at(MON, 8, 10), push)).toEqual([]);
  doneChecked(db, 'work', at(MON, 8, 15), 'failed');
  expect(await runBriefs(db, at(MON, 8, 20), push)).toEqual(['work']);
  const late = seed();
  late.prepare("DELETE FROM meta WHERE key LIKE '%donecheck:%'").run();
  expect(await runBriefs(late, at(MON, 8, 59), push)).toEqual([]);
  expect(await runBriefs(late, at(MON, 9), push)).toEqual(['work']);
});

it('stops waiting when the done check was cut off by a hub restart', () => {
  const db = seed();
  db.prepare("DELETE FROM meta WHERE key LIKE '%donecheck:%'").run();
  setMeta(db, `donecheck:work:${ymd(at(MON, 8))}`, JSON.stringify({ tries: 1, started: at(MON, 7) }));
  expect(waitsForDoneCheck(db, 'work', at(MON, 7, 10), at(MON, 6))).toBe(true);
  expect(waitsForDoneCheck(db, 'work', at(MON, 7, 10), at(MON, 7, 5))).toBe(false);
  expect(waitsForDoneCheck(db, 'work', at(MON, 7, 31), at(MON, 6))).toBe(false);
});

it('stops waiting when the done check is paused at the usage limit', async () => {
  const push = async () => true;
  const db = seed();
  db.prepare("DELETE FROM meta WHERE key LIKE '%donecheck:%'").run();
  setMeta(
    db,
    `paused:donecheck:${ACCOUNT_OF.work}`,
    JSON.stringify({ scan: 'donecheck', reason: 'Claude usage limit', until: at(MON, 8) }),
  );
  expect(await runBriefs(db, at(MON, 8), push)).toEqual([]);
  setMeta(
    db,
    `paused:donecheck:${ACCOUNT_OF.work}`,
    JSON.stringify({ scan: 'donecheck', reason: 'Claude usage limit', until: at(MON, 11) }),
  );
  expect(await runBriefs(db, at(MON, 8, 5), push)).toEqual(['work']);
});

it('retries a failed push without storing the brief twice', async () => {
  const db = seed();
  expect(await runBriefs(db, at(MON, 8), async () => false)).toEqual([]);
  expect(await runBriefs(db, at(MON, 8, 1), async () => true)).toEqual(['work']);
  expect(db.prepare("SELECT to_at FROM briefs WHERE profile = 'work'").all()).toEqual([{ to_at: at(MON, 8) }]);
});

it('sends a brief that was empty at 08:00 once the calendar lands', async () => {
  const db = seed();
  expect(await runBriefs(db, at(MON, 8), async () => true)).toEqual(['work']);
  db.prepare(
    "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at) VALUES ('p', 'personal', 1, 0, 'Dentist', ?, ?)",
  ).run(at(MON, 16), at(MON, 17));
  expect(await runBriefs(db, at(MON, 9), async () => true)).toEqual(['personal']);
});

it('sends a brief at 13:00 when the hub was down all morning', async () => {
  expect(await runBriefs(seed(), at(MON, 13), async () => true)).toEqual(['work']);
});

it('writes no brief for an empty day and none twice', async () => {
  const db = openDb(':memory:');
  expect(await runBriefs(db, at(MON, 8), async () => true)).toEqual([]);
  expect(db.prepare('SELECT COUNT(*) AS n FROM briefs').get()).toEqual({ n: 0 });
  const full = seed();
  await runBriefs(full, at(MON, 8), async () => true);
  await runBriefs(full, at(MON, 9), async () => true);
  expect(full.prepare("SELECT COUNT(*) AS n FROM briefs WHERE kind = 'morning'").get()).toEqual({ n: 1 });
});
