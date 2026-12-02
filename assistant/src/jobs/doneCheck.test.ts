import { expect, test } from 'bun:test';
import { openDb } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { DAY } from '../core/time.js';
import { closeShipped, doneCheck, markChecked, pickTasks, runDoneChecks, type Verdict } from './doneCheck.js';

const NOW = new Date(2026, 11, 2, 9, 30).getTime();
const OLD = NOW - 3 * DAY;
type Db = ReturnType<typeof openDb>;
const item = (db: Db, id: string, fields: Record<string, unknown>, at = OLD, profile: 'work' | 'personal' = 'work') =>
  applyChanges(db, [{ table: 'items', id, profile, updated_at: at, fields: { title: id, status: 'open', source: 'slack', ...fields } }]);
const get = (db: Db, id: string) => db.prepare('SELECT status, text, tags FROM items WHERE id = ?').get(id) as { status: string; text: string | null; tags: string | null };

test('picks open and suggested tasks untouched for a day, leaving calendar, points, closed and other profiles', () => {
  const db = openDb(':memory:');
  item(db, 'open', {});
  item(db, 'suggested', { status: 'suggested', source: 'gmail' });
  item(db, 'hand', { source: null });
  item(db, 'done', { status: 'done' });
  item(db, 'dismissed', { status: 'dismissed' });
  item(db, 'cal', { source: 'calendar' });
  item(db, 'points', { source: 'points' });
  item(db, 'fresh', {}, NOW - DAY / 2);
  item(db, 'edited', {});
  applyChanges(db, [{ table: 'items', id: 'edited', profile: 'work', updated_at: NOW - 60_000, fields: { title: 'renamed' } }]);
  item(db, 'other', {}, OLD, 'personal');
  expect(pickTasks(db, 'work', NOW).map((t) => t.id).sort()).toEqual(['hand', 'open', 'suggested']);
});

test('a rollover move does not count as touching a task', () => {
  const db = openDb(':memory:');
  item(db, 'rolled', { at: OLD });
  applyChanges(db, [{ table: 'items', id: 'rolled', profile: 'work', updated_at: NOW - 60_000, fields: { at: NOW, rolls: 1, rolled_from: OLD } }]);
  expect(pickTasks(db, 'work', NOW).map((t) => t.id)).toEqual(['rolled']);
});

test('leaves a task the user reopened after the check closed it for 14 days', () => {
  const db = openDb(':memory:');
  item(db, 'kept', { tags: 'work' }, NOW - 20 * DAY);
  applyChanges(db, [{ table: 'items', id: 'kept', profile: 'work', updated_at: NOW - 10 * DAY, fields: { status: 'open', tags: 'work keep-open' } }]);
  item(db, 'expired', {}, NOW - 20 * DAY);
  applyChanges(db, [{ table: 'items', id: 'expired', profile: 'work', updated_at: NOW - 15 * DAY, fields: { status: 'open', tags: 'keep-open' } }]);
  expect(pickTasks(db, 'work', NOW).map((t) => t.id)).toEqual(['expired']);
});

test('sends unchecked tasks first, then the oldest check, at most the cap', () => {
  const db = openDb(':memory:');
  for (const id of ['a', 'b', 'c', 'd']) item(db, id, {});
  markChecked(db, ['a'], NOW - 2 * DAY);
  markChecked(db, ['b'], NOW - 3 * DAY);
  markChecked(db, ['c'], NOW - DAY);
  expect(pickTasks(db, 'work', NOW, 3).map((t) => t.id)).toEqual(['d', 'b', 'a']);
});

test('closes a task whose source or text holds a shipped PR URL, with no model call', () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO shipped_prs (profile, id, title, repo, url, at) VALUES (?, ?, ?, ?, ?, ?)').run('work', 'p1', 'Add the gateway', 'org/api', 'https://github.com/org/api/pull/41', NOW - DAY);
  item(db, 'by-url', { source_url: 'https://github.com/org/api/pull/41', tags: 'review' });
  item(db, 'by-text', { status: 'suggested', text: 'Look at https://github.com/org/api/pull/41 today' });
  item(db, 'longer', { text: 'https://github.com/org/api/pull/412' });
  item(db, 'other-profile', { source_url: 'https://github.com/org/api/pull/41' }, OLD, 'personal');
  const rest = closeShipped(db, [...pickTasks(db, 'work', NOW), ...pickTasks(db, 'personal', NOW)], NOW);
  expect(rest.map((t) => t.id).sort()).toEqual(['longer', 'other-profile']);
  expect(get(db, 'by-url')).toEqual({ status: 'done', text: 'Closed by the done check: PR merged: Add the gateway https://github.com/org/api/pull/41', tags: 'review auto-done' });
  expect(get(db, 'by-text')).toEqual({ status: 'dismissed', text: 'Look at https://github.com/org/api/pull/41 today\n\nClosed by the done check: PR merged: Add the gateway https://github.com/org/api/pull/41', tags: 'auto-done' });
  expect(pickTasks(db, 'work', NOW).map((t) => t.id)).toEqual(['longer']);
});

type Tools = { name: string; handler: (a: unknown, extra: unknown) => Promise<unknown> }[];
const stub = (checks: Verdict[], calls: { prompt: string; names: string[] }[] = [], results = checks.map((c) => c.url ?? '')) => async (prompt: string, tools: unknown, _done: unknown, _profile: unknown, onResult: (text: string) => void) => {
  const t = tools as Tools;
  calls.push({ prompt, names: t.map((x) => x.name) });
  for (const r of results) onResult(JSON.stringify([{ type: 'tool_result', content: [{ type: 'text', text: `found ${r}` }] }]));
  await t.find((x) => x.name === 'save_checks')!.handler({ checks }, {});
};
const seen = (db: Db) => JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'donecheck:seen'").get() as { value: string }).value) as Record<string, number>;

test('a done verdict with a URL closes open tasks as done and suggested ones as dismissed', async () => {
  const db = openDb(':memory:');
  item(db, 'open', { title: 'Reply to Kim' });
  item(db, 'sugg', { status: 'suggested', text: 'from mail' });
  const calls: { prompt: string; names: string[] }[] = [];
  const r = await doneCheck(db, 'work', NOW, stub([
    { id: 'open', verdict: 'done', url: 'https://x.slack.com/archives/C1/p1', reason: 'I replied in the thread' },
    { id: 'sugg', verdict: 'done', url: 'https://mail.google.com/mail/u/0/#all/abc', reason: 'Sent the file' },
  ], calls));
  expect(r).toEqual({ checked: 2, closed: 2 });
  expect(calls[0].names).toEqual(['save_checks', 'task_context']);
  expect(calls[0].prompt).toContain('- open [slack] Reply to Kim');
  expect(get(db, 'open')).toEqual({ status: 'done', text: 'Closed by the done check: I replied in the thread https://x.slack.com/archives/C1/p1', tags: 'auto-done' });
  expect(get(db, 'sugg')).toEqual({ status: 'dismissed', text: 'from mail\n\nClosed by the done check: Sent the file https://mail.google.com/mail/u/0/#all/abc', tags: 'auto-done' });
});

test('done without a URL, unsure and open change nothing but the checked time', async () => {
  const db = openDb(':memory:');
  for (const id of ['nourl', 'unsure', 'open']) item(db, id, {});
  await doneCheck(db, 'work', NOW, stub([
    { id: 'nourl', verdict: 'done', reason: 'probably' },
    { id: 'unsure', verdict: 'unsure', url: 'https://example.com' },
    { id: 'open', verdict: 'open' },
  ]));
  for (const id of ['nourl', 'unsure', 'open']) expect(get(db, id)).toEqual({ status: 'open', text: null, tags: null });
  expect(seen(db)).toEqual({ nourl: NOW, unsure: NOW, open: NOW });
});

test('a done verdict closes only with a URL seen in a tool result of the pass or the task\'s own link', async () => {
  const db = openDb(':memory:');
  item(db, 'made-up', {});
  item(db, 'seen', {});
  item(db, 'own', { source_url: 'https://x.slack.com/archives/C1/p9' });
  const r = await doneCheck(db, 'work', NOW, stub([
    { id: 'made-up', verdict: 'done', url: 'https://x.slack.com/archives/C1/p404', reason: 'replied' },
    { id: 'seen', verdict: 'done', url: 'https://linear.app/x/issue/AIE-1', reason: 'issue closed' },
    { id: 'own', verdict: 'done', url: 'https://x.slack.com/archives/C1/p9', reason: 'answered' },
  ], [], ['https://linear.app/x/issue/AIE-1']));
  expect(r).toEqual({ checked: 3, closed: 2 });
  expect(get(db, 'made-up')).toEqual({ status: 'open', text: null, tags: null });
  expect(get(db, 'seen').status).toBe('done');
  expect(get(db, 'own').status).toBe('done');
  expect(seen(db)['made-up']).toBe(NOW);
});

test('shipped PR tasks close with no model call', async () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO shipped_prs (profile, id, title, repo, url, at) VALUES (?, ?, ?, ?, ?, ?)').run('work', 'p1', 'Add the gateway', 'org/api', 'https://github.com/org/api/pull/41', NOW - DAY);
  item(db, 'pr', { source_url: 'https://github.com/org/api/pull/41' });
  const calls: { prompt: string; names: string[] }[] = [];
  expect(await doneCheck(db, 'work', NOW, stub([], calls))).toEqual({ checked: 1, closed: 1 });
  expect(calls).toEqual([]);
});

test('fails when the model does not save', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  let err = '';
  await doneCheck(db, 'work', NOW, async () => {}).catch((e: Error) => (err = e.message));
  expect(err).toBe('Haiku did not save the done check');
});

test('runs once per profile on a weekday from 09:00, skips paused profiles and records scan:donecheck', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  item(db, 'b', {}, OLD, 'personal');
  const calls: { prompt: string; names: string[] }[] = [];
  const model = stub([{ id: 'a', verdict: 'open' }], calls);
  const notPaused = async () => false;
  expect(await runDoneChecks(db, new Date(2026, 11, 2, 8, 59).getTime(), model, notPaused)).toEqual([]);
  expect(await runDoneChecks(db, new Date(2026, 11, 5, 10).getTime(), model, notPaused)).toEqual([]);
  expect(await runDoneChecks(db, NOW, model, async (_db, p) => p === 'personal')).toEqual(['work']);
  expect(await runDoneChecks(db, NOW + 60_000, model, notPaused)).toEqual(['personal']);
  expect(await runDoneChecks(db, NOW + 120_000, model, notPaused)).toEqual([]);
  expect(calls.length).toBe(2);
  const scan = JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'scan:donecheck'").get() as { value: string }).value);
  expect(scan.counts).toEqual({ checked: 1, closed: 0 });
  expect(await runDoneChecks(db, NOW + DAY, model, notPaused)).toEqual(['work', 'personal']);
});

test('a failed run is recorded and not retried the same day', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  let runs = 0;
  const fail = async () => { runs++; };
  await runDoneChecks(db, NOW, fail, async (_db, p) => p === 'personal');
  await runDoneChecks(db, NOW + 60_000, fail, async (_db, p) => p === 'personal');
  expect(runs).toBe(1);
  const scan = JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'scan:donecheck'").get() as { value: string }).value);
  expect(scan.error).toBe('Haiku did not save the done check');
});
