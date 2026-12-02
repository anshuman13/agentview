import { expect, test } from 'bun:test';
import { openDb } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { DAY } from '../core/time.js';
import { closeShipped, markChecked, pickTasks } from './doneCheck.js';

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
