import { describe, expect, test } from 'bun:test';
import { openDb } from '../core/db.js';
import { mailId, saveMail, saveWaiting, unanswered } from './gmail.js';
import { acceptAsk } from '../slack/slackSave.js';
import { addWorkdays } from '../core/time.js';
import { applyChanges } from '../core/sync.js';

const at = (d: number, h: number, m = 0) => new Date(2026, 9, d, h, m).getTime();
// Each thread gets its own topic, so asks are not taken for repeats of each other.
const ask = (thread_id: string, urgent = false, url?: string, from = 'Kim') => ({
  thread_id,
  url,
  from,
  title: `Reply ${thread_id.replace(/\W/g, '')}topic`,
  quote: 'Can you review this?',
  urgent,
});
const item = (db: ReturnType<typeof openDb>, thread: string) =>
  db.prepare('SELECT status, source, source_url, people FROM items WHERE id = ?').get(mailId(thread)) as {
    status: string;
    source: string;
    source_url: string;
    people: string;
  } | null;

describe('saveMail', () => {
  test('saves new threads for review once, and returns only new urgent ones', () => {
    const db = openDb(':memory:');
    expect(
      saveMail(db, { asks: [ask('t1', true), ask('t2'), ask('t2'), ask('bad id')], answered: [] }, at(27, 10)).added,
    ).toBe(2);
    expect(item(db, 't1')).toEqual({
      status: 'open',
      source: 'gmail',
      source_url: 'https://mail.google.com/mail/u/0/#all/t1',
      people: 'Kim',
    });
    expect(item(db, 'bad id')).toBeNull();
    expect(db.prepare('SELECT group_name FROM items WHERE id = ?').get(mailId('t1'))).toEqual({ group_name: 'Mail' });
    expect(saveMail(db, { asks: [ask('t1', true)], answered: [] }, at(27, 11))).toEqual({
      added: 0,
      urgent: [],
      said: 0,
    });
  });

  test('keeps a web link from the tool and drops anything else', () => {
    const db = openDb(':memory:');
    saveMail(
      db,
      {
        asks: [ask('t1', false, 'https://mail.example.test/t1'), ask('t2', false, 'javascript:alert(1)')],
        answered: [],
      },
      at(27, 10),
    );
    expect(item(db, 't1')?.source_url).toBe('https://mail.example.test/t1');
    expect(item(db, 't2')?.source_url).toBe('https://mail.google.com/mail/u/0/#all/t2');
  });

  test('closes answered threads, also ones I took', () => {
    const db = openDb(':memory:');
    saveMail(db, { asks: [ask('t1'), ask('t2')], answered: [] }, at(27, 10));
    expect(acceptAsk(db, mailId('t2'), 'gmail', at(27, 10, 30))).toBe(true);
    expect(item(db, 't2')?.status).toBe('open');
    saveMail(db, { asks: [], answered: ['t1', 't2', 't3'] }, at(27, 11));
    expect(item(db, 't1')?.status).toBe('done');
    expect(item(db, 't2')?.status).toBe('done');
  });

  test('closes with the reason, the thread link and auto-done, and leaves a kept-open one open', () => {
    const db = openDb(':memory:');
    saveMail(
      db,
      {
        asks: [ask('t1'), ask('t2')],
        answered: [],
        said: [{ thread_id: 'p1', to: 'Kim', title: 'Send Kim the budget', quote: "I'll send it" }],
      },
      at(27, 10),
    );
    applyChanges(db, [
      { table: 'items', id: mailId('t2'), profile: 'work', updated_at: at(27, 10, 30), fields: { tags: 'keep-open' } },
    ]);
    saveMail(db, { asks: [], answered: ['t1', 't2'], fulfilled: ['p1'] }, at(27, 11));
    const row = (id: string) =>
      db.prepare('SELECT status, text, tags FROM items WHERE id = ?').get(id) as {
        status: string;
        text: string;
        tags: string | null;
      };
    expect(row(mailId('t1'))).toEqual({
      status: 'done',
      text: 'Can you review this?\n\nClosed by the done check: Answered by mail https://mail.google.com/mail/u/0/#all/t1',
      tags: 'auto-done',
    });
    expect(row('said:gmail:p1')).toEqual({
      status: 'done',
      text: "I'll send it\n\nClosed by the done check: Done by mail https://mail.google.com/mail/u/0/#all/p1",
      tags: 'auto-done',
    });
    expect(row(mailId('t2'))).toEqual({ status: 'open', text: 'Can you review this?', tags: 'keep-open' });
  });

  test('closes fulfilled promises and never changes done or dismissed rows', () => {
    const db = openDb(':memory:');
    const said = (thread_id: string) => ({
      thread_id,
      to: 'Kim',
      title: { p1: 'Send Kim the budget', p2: 'Book the venue', p3: 'Share slides with Ola' }[thread_id] ?? '',
      quote: "I'll send it",
    });
    saveMail(
      db,
      { asks: [ask('t1'), ask('t2')], answered: [], said: [said('p1'), said('p2'), said('p3')] },
      at(27, 10),
    );
    const status = (id: string) =>
      (db.prepare('SELECT status FROM items WHERE id = ?').get(id) as { status: string }).status;
    const set = db.prepare('UPDATE items SET status = ? WHERE id = ?');
    set.run('open', 'said:gmail:p1');
    set.run('done', mailId('t1'));
    set.run('dismissed', mailId('t2'));
    set.run('dismissed', 'said:gmail:p3');
    saveMail(db, { asks: [], answered: ['t1', 't2'], fulfilled: ['p1', 'p2', 'p3', 't1'] }, at(27, 11));
    expect(status('said:gmail:p1')).toBe('done');
    expect(status('said:gmail:p2')).toBe('done');
    expect(status('said:gmail:p3')).toBe('dismissed');
    expect(item(db, 't1')?.status).toBe('done');
    expect(item(db, 't2')?.status).toBe('dismissed');
  });
});

test('skips a similar ask from the same sender on another thread', () => {
  const db = openDb(':memory:');
  saveMail(db, { asks: [{ ...ask('t1'), title: 'Review the budget draft' }], answered: [] }, at(27, 10));
  const r = saveMail(
    db,
    {
      asks: [
        { ...ask('t2'), from: ' kim ', title: 'Review budget draft' },
        { ...ask('t3', false, undefined, 'Ola'), title: 'Review the budget draft' },
      ],
      answered: [],
    },
    at(27, 11),
  );
  expect(r.added).toBe(1);
  expect(item(db, 't2')).toBeNull();
  expect(item(db, 't3')?.people).toBe('Ola');
});

test('saves my promises with their due time', () => {
  const db = openDb(':memory:');
  const r = saveMail(
    db,
    {
      asks: [ask('t1')],
      answered: [],
      said: [
        { thread_id: 't1', to: 'Kim', title: 'Send Kim the draft', quote: "I'll send it Friday", due: '2026-10-30' },
      ],
    },
    at(27, 10),
  );
  expect(r.said).toBe(1);
  expect(db.prepare('SELECT at, status FROM items WHERE id = ?').get('said:gmail:t1')).toEqual({
    at: at(30, 9),
    status: 'suggested',
  });
  expect(item(db, 't1')?.status).toBe('open');
});

test('lists a sent question after three workdays and drops it on a reply or after 14 days', () => {
  const db = openDb(':memory:');
  const sent = (thread_id: string, sent_at: string) => ({ thread_id, to: 'Ola', subject: 'Budget', sent_at });
  // Thursday 10:00 plus three workdays is Tuesday 10:00.
  expect(
    saveWaiting(db, [sent('t1', '2026-10-29T10:00'), sent('t2', '2026-10-21T12:00')], [], at(34, 9, 59)).map(
      (w) => w.thread,
    ),
  ).toEqual(['t2']);
  expect(saveWaiting(db, [sent('t1', '2026-10-29T10:00')], [], at(34, 10)).map((w) => w.thread)).toEqual(['t2', 't1']);
  expect(saveWaiting(db, [], ['t1'], at(34, 11)).map((w) => w.thread)).toEqual(['t2']);
  expect(saveWaiting(db, [], [], at(35, 13))).toEqual([]);
  expect(unanswered(db)).toEqual([]);
});

test('counts workdays across a weekend', () => {
  expect(addWorkdays(at(30, 15), 3)).toBe(at(35, 15));
  expect(addWorkdays(at(31, 12), 1)).toBe(at(33, 12));
  expect(addWorkdays(at(33, 8), -3)).toBe(at(28, 8));
});
