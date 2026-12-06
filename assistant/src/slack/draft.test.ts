import { expect, test } from 'bun:test';
import { openDb } from '../core/db.js';
import { askContext, contextText, liveClaims, slotLines, taskContext } from './draft.js';
import { applyChanges } from '../core/sync.js';

const now = new Date(2026, 9, 28, 12).getTime();

test('askContext keeps live claims and recent decisions that share two key words, best first', () => {
  const db = openDb(':memory:');
  const row = (table: string, id: string, fields: Record<string, unknown>) => ({
    table,
    id,
    profile: 'work' as const,
    updated_at: now,
    fields,
  });
  applyChanges(db, [
    row('pages', 'p1', { title: 'Billing', state: 'live' }),
    row('pages', 'p2', { title: 'Old', state: 'retired' }),
    row('facts', 'f1', { page_id: 'p1', text: 'Invoices export runs nightly to the finance bucket.' }),
    row('facts', 'f2', {
      page_id: 'p1',
      text: 'Invoices export moved to weekly runs to the finance bucket.',
      superseded_by: 'f3',
    }),
    row('facts', 'f3', { page_id: 'p2', text: 'Invoices export runs to the finance bucket.' }),
    row('facts', 'f4', { page_id: 'p1', text: 'Invoices are in euros.' }),
    row('meetings', 'm1', {
      title: 'Billing sync',
      starts_at: now - 2 * 86400000,
      decisions: JSON.stringify(['Invoices export goes weekly from November']),
    }),
    row('meetings', 'm2', {
      title: 'Old sync',
      starts_at: now - 60 * 86400000,
      decisions: JSON.stringify(['Invoices export goes daily']),
    }),
    row('items', 't1', { title: 'Fix the invoices export to finance', status: 'open', at: now + 86400000 }),
    row('items', 't2', { title: 'Invoices export retry', status: 'done' }),
    row('items', 't3', { title: 'Reply about the invoices export', status: 'open', source: 'slack' }),
  ]);
  const slack = db.prepare(
    'INSERT INTO slack_decisions (profile, id, text, channel, url, at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  slack.run(
    'work',
    'd1',
    'Finance gets the invoices export as CSV',
    'billing',
    'https://example.com/d1',
    now - 3 * 86400000,
  );
  slack.run(
    'work',
    'd2',
    'Finance gets the invoices export as XLSX',
    'billing',
    'https://example.com/d2',
    now - 20 * 86400000,
  );
  expect(askContext(db, 'Can you check why the invoices export to finance failed?', now)).toEqual({
    claims: [{ id: 'f1', line: 'Billing: Invoices export runs nightly to the finance bucket.', url: null, at: now }],
    decisions: [
      'Finance gets the invoices export as CSV (#billing, 2026-10-25, see https://example.com/d1)',
      'Invoices export goes weekly from November (Billing sync)',
    ],
    tasks: ['Fix the invoices export to finance, due 2026-10-29'],
    person: undefined,
  });
  // A short ask matches on one key word.
  expect(askContext(db, 'invoices?', now).claims.map((c) => c.id)).toEqual(['f4', 'f1']);
});

test('askContext names a text-only task by its first line', () => {
  const db = openDb(':memory:');
  applyChanges(db, [
    {
      table: 'items',
      id: 't1',
      profile: 'work',
      updated_at: now,
      fields: { title: null, text: 'Fix invoices export to finance\nsee thread', status: 'open' },
    },
  ]);
  expect(askContext(db, 'why did the invoices export to finance fail?', now).tasks).toEqual([
    'Fix invoices export to finance',
  ]);
});

test('askContext ranks the claim with the most shared rare words first and needs two of a long ask', () => {
  const db = openDb(':memory:');
  const row = (table: string, id: string, fields: Record<string, unknown>) => ({
    table,
    id,
    profile: 'work' as const,
    updated_at: now,
    fields,
  });
  applyChanges(db, [
    row('pages', 'p1', { title: 'Systems', state: 'live' }),
    row('facts', 'f1', { page_id: 'p1', text: 'The gateway enforces a rate limit for every user.' }),
    row('facts', 'f2', { page_id: 'p1', text: 'The gateway runs in the main cluster.' }),
  ]);
  expect(askContext(db, 'what is the gateway rate limit per user', now).claims.map((c) => c.id)).toEqual(['f1']);
  expect(askContext(db, 'where does the gateway deploy, and who approves releases to production', now).claims).toEqual(
    [],
  );
});

test('askContext ranks a Support FAQ claim first on a tie and keeps its link; liveClaims drops dead ids', () => {
  const db = openDb(':memory:');
  const row = (table: string, id: string, fields: Record<string, unknown>) => ({
    table,
    id,
    profile: 'work' as const,
    updated_at: now,
    fields,
  });
  applyChanges(db, [
    row('pages', 'p1', { title: 'Billing', state: 'live' }),
    row('pages', 'p2', { title: 'Support FAQ', state: 'live' }),
    row('facts', 'f1', {
      page_id: 'p1',
      text: 'Invoices export runs nightly to the finance bucket.',
      sources: JSON.stringify([{ kind: 'slack', label: 'x', url: 'https://example.com/u' }]),
    }),
    row('facts', 'f2', {
      page_id: 'p2',
      text: 'Invoices export runs nightly to the finance bucket.',
      sources: JSON.stringify([{ kind: 'slack', label: 'x', url: 'https://example.com/t' }]),
    }),
    row('facts', 'f3', { page_id: 'p1', text: 'Old invoices export.', superseded_by: 'f1' }),
  ]);
  const { claims } = askContext(db, 'why did the invoices export to finance fail?', now);
  expect(claims.map((c) => c.id)).toEqual(['f2', 'f1']);
  expect(claims[0].url).toBe('https://example.com/t');
  expect(liveClaims(db, ['f1', 'f3', 'nope'])).toEqual(['f1']);
});

test('askContext adds what I know about the asker', () => {
  const db = openDb(':memory:');
  const row = (table: string, id: string, fields: Record<string, unknown>) => ({
    table,
    id,
    profile: 'work' as const,
    updated_at: now,
    fields,
  });
  applyChanges(db, [
    row('pages', 'p1', { title: 'Who does what', state: 'live' }),
    row('facts', 'f1', { page_id: 'p1', text: 'Mira owns the invoices export.' }),
    row('facts', 'f2', { page_id: 'p1', text: 'Miranda owns the roadmap.' }),
    row('items', 'said:s1', {
      title: 'Send Mira the export',
      status: 'open',
      source: 'slack',
      people: 'Mira Test · #billing',
      at: now + 86400000,
    }),
    row('items', 'said:s2', {
      title: 'Send Miranda the plan',
      status: 'open',
      source: 'slack',
      people: 'Miranda Test · #billing',
    }),
    row('items', 'said:s3', {
      title: 'Send Mira the old file',
      status: 'done',
      source: 'slack',
      people: 'Mira Test · #billing',
    }),
  ]);
  db.prepare(
    'INSERT INTO replies (profile, id, who, chat, mode, status, at, text, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('work', 'r1', 'Mira Test', '#billing', 'live', 'sent', now - 86400000, 'It runs nightly.', now - 86400000);
  expect(askContext(db, 'invoices?', now, 'Mira Test').person).toEqual({
    role: ['Mira owns the invoices export.'],
    replies: ['2026-10-27: It runs nightly.'],
    promises: ['Send Mira the export, due 2026-10-29'],
  });
  expect(askContext(db, 'invoices?', now).person).toBeUndefined();
});

test('askContext lists a text-only promise by its first line', () => {
  const db = openDb(':memory:');
  applyChanges(db, [
    {
      table: 'items',
      id: 'said:s1',
      profile: 'work',
      updated_at: now,
      fields: { title: null, text: 'Send Ada the deck\nby Friday', status: 'open', source: 'slack', people: 'Ada' },
    },
  ]);
  expect(askContext(db, 'any update on the deck?', now, 'Ada').person?.promises[0]).toStartWith('Send Ada the deck');
});

test('contextText dates a claim older than 30 days', () => {
  const ctx = {
    claims: [
      { id: 'f1', line: 'Billing: Invoices are in euros.', url: null, at: now - 40 * 86400000 },
      {
        id: 'f2',
        line: 'Billing: Invoices export runs nightly.',
        url: 'https://example.com/x',
        at: now - 2 * 86400000,
      },
    ],
    decisions: [],
    tasks: ['Fix the export'],
    person: undefined,
  };
  expect(contextText(ctx, now)).toBe(
    'Wiki [f1]: Billing: Invoices are in euros. (as of 2026-09-18)\nWiki [f2]: Billing: Invoices export runs nightly. (see https://example.com/x)\nMy task: Fix the export',
  );
});

test('slotLines offers half hours around meetings over the next two working days', () => {
  // Wednesday 28 Oct 2026, 12:00, with a meeting 12:00-13:00 and the afternoon 14:00-17:00 blocked.
  const h = 3600000;
  const slots = slotLines(
    [
      [now, now + h],
      [now + 2 * h, now + 5 * h],
    ],
    now,
  );
  expect(slots).toEqual(['Wednesday 2026-10-28 13:00-13:30', 'Thursday 2026-10-29 08:00-08:30']);
  // Friday evening rolls to Monday.
  const friday = new Date(2026, 9, 30, 18).getTime();
  expect(slotLines([], friday)[0]).toBe('Monday 2026-11-02 08:00-08:30');
});

test('taskContext returns live claims, recent decisions and shipped PRs for a task, and its notes', () => {
  const db = openDb(':memory:');
  const at = new Date(2026, 11, 2, 12).getTime();
  const row = (table: string, id: string, fields: Record<string, unknown>) => ({
    table,
    id,
    profile: 'work' as const,
    updated_at: at,
    fields,
  });
  applyChanges(db, [
    row('pages', 'p1', { title: 'Releases', state: 'live' }),
    row('facts', 'f1', { page_id: 'p1', text: 'As of 1 Dec 2026, PR #412 shipped' }),
    row('facts', 'f2', { page_id: 'p1', text: 'As of 1 Dec 2026, PR #412 shipped', state: 'retired' }),
    row('facts', 'f3', { page_id: 'p1', text: 'As of 1 Dec 2026, PR #412 shipped', state: 'rejected' }),
    row('items', 't1', { title: 'Merge PR #412', status: 'open', text: 'Waiting on review from Mira' }),
  ]);
  const slack = db.prepare(
    'INSERT INTO slack_decisions (profile, id, text, channel, url, at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  slack.run('work', 'd1', 'We merge 412 today', 'eng', 'https://example.com/d1', at - 86400000);
  slack.run('work', 'd2', 'We merge 412 next week', 'eng', 'https://example.com/d2', at - 20 * 86400000);
  const pr = db.prepare('INSERT INTO shipped_prs (profile, id, title, repo, url, at) VALUES (?, ?, ?, ?, ?, ?)');
  pr.run('work', 'r1', 'Merge 412 into main', 'app', 'https://example.com/pr/412', at - 86400000);
  pr.run('work', 'r2', 'Merge 412 hotfix', 'app', 'https://example.com/pr/1', at - 20 * 86400000);
  expect(taskContext(db, 't1', at)).toEqual({
    title: 'Merge PR #412',
    claims: [{ id: 'f1', line: 'Releases: As of 1 Dec 2026, PR #412 shipped', url: null, at }],
    decisions: ['We merge 412 today (#eng, 2026-12-01, see https://example.com/d1)'],
    prs: ['Merge 412 into main (app, merged 2026-12-01, https://example.com/pr/412)'],
    meetings: [],
    notes: 'Waiting on review from Mira',
  });
  expect(taskContext(db, 'missing', at)).toBeNull();
});

test('taskContext names a text-only task by its first line and is null for a blank one', () => {
  const db = openDb(':memory:');
  const at = new Date(2026, 11, 2, 12).getTime();
  const row = (id: string, fields: Record<string, unknown>) => ({
    table: 'items',
    id,
    profile: 'work' as const,
    updated_at: at,
    fields,
  });
  applyChanges(db, [
    row('t1', { title: null, status: 'open', text: 'Fix invoices export to finance\nsee thread' }),
    row('t2', { title: null, status: 'open', text: '  ' }),
  ]);
  db.prepare('INSERT INTO shipped_prs (profile, id, title, repo, url, at) VALUES (?, ?, ?, ?, ?, ?)').run(
    'work',
    'r1',
    'Fix invoices export to finance job',
    'app',
    'https://example.com/pr/9',
    at - 86400000,
  );
  const c = taskContext(db, 't1', at);
  if (!c) throw new Error('no task context');
  expect(c.title).toBe('Fix invoices export to finance');
  expect(c.prs).toEqual(['Fix invoices export to finance job (app, merged 2026-12-01, https://example.com/pr/9)']);
  expect(taskContext(db, 't2', at)).toBeNull();
});

test('taskContext lists matching lines of meetings held after the task was made, not its own or earlier ones', () => {
  const db = openDb(':memory:');
  const at = new Date(2026, 11, 3, 12).getTime();
  const made = at - 2 * 86400000;
  const row = (table: string, id: string, fields: Record<string, unknown>, when = at) => ({
    table,
    id,
    profile: 'work' as const,
    updated_at: when,
    fields,
  });
  const meeting = (id: string, starts: number, decisions: string[], summary = '') =>
    row('meetings', id, {
      title: `Sync ${id}`,
      starts_at: starts,
      ends_at: starts + 1800000,
      decisions: JSON.stringify(decisions),
      summary,
      calendar_url: `https://cal.example/${id}`,
    });
  applyChanges(db, [
    row(
      'items',
      'a1',
      { title: 'Send pricing deck to Acme', status: 'open', source: 'action', meeting_id: 'own' },
      made,
    ),
    meeting('own', at - 3600000, ['Pricing deck sent to Acme']),
    meeting('earlier', made - 86400000, ['Pricing deck for Acme is drafted']),
    meeting('later', at - 86400000, ['Ship the new login'], '- Pricing deck went to Acme on Monday\n- Hiring update'),
  ]);
  const c = taskContext(db, 'a1', at);
  if (!c) throw new Error('no task context');
  expect(c.meetings).toEqual([
    'Pricing deck went to Acme on Monday (Sync later, 2026-12-02, see https://cal.example/later)',
  ]);
});
