import { beforeEach, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { openDb } from './db.js';
import { applyChanges, type Change } from './sync.js';
import { sameAsk, seenItems } from './seen.js';
import { DAY } from '../../../shared/time.js';

const NOW = Date.UTC(2026, 11, 2, 12);
let db: Database;
beforeEach(() => {
  db = openDb(':memory:');
});

const item = (id: string, fields: Record<string, unknown>, age = 0) =>
  applyChanges(db, [
    {
      table: 'items',
      id,
      profile: 'work',
      updated_at: NOW - age * DAY,
      fields: { status: 'open', ...fields },
    } as Change,
  ]);

test('sameAsk needs two shared words that cover most of the shorter title', () => {
  expect(sameAsk('Review the gateway PR', 'Review gateway PR for Kim')).toBe(true);
  expect(sameAsk('Review the gateway PR', 'Deploy the gateway')).toBe(false);
});

test('matches open items of any source', () => {
  item('job:1', { source: 'job', title: 'Review the gateway PR' });
  const seen = seenItems(db, 'work', NOW);
  expect(seen.known('slack:x', 'Review gateway PR', 'Kim')).toBe(true);
});

test('matches closed items for 30 days', () => {
  item('slack:a', { source: 'slack', title: 'Send the budget sheet', status: 'dismissed' }, 20);
  item('gmail:b', { source: 'gmail', title: 'Book the offsite venue', status: 'done' }, 40);
  const seen = seenItems(db, 'work', NOW);
  expect(seen.known('gmail:x', 'Send budget sheet', null)).toBe(true);
  expect(seen.known('slack:y', 'Book offsite venue', null)).toBe(false);
});

test('keeps asks and promises apart and checks the person when both have one', () => {
  item('slack:a', { source: 'slack', title: 'Send the budget sheet', people: 'Kim' });
  const seen = seenItems(db, 'work', NOW);
  expect(seen.known('said:gmail:x', 'Send the budget sheet', 'Kim')).toBe(false);
  expect(seen.known('gmail:x', 'Send the budget sheet', 'Ola')).toBe(false);
  expect(seen.known('meeting:x', 'Send the budget sheet', null)).toBe(true);
});

test('skips other profiles and remembers added items', () => {
  applyChanges(db, [
    {
      table: 'items',
      id: 'p:1',
      profile: 'personal',
      updated_at: NOW,
      fields: { status: 'open', title: 'Send the budget sheet' },
    } as Change,
  ]);
  const seen = seenItems(db, 'work', NOW);
  expect(seen.known('slack:x', 'Send the budget sheet', null)).toBe(false);
  seen.add('slack:x', 'Send the budget sheet', null);
  expect(seen.known('gmail:x', 'Send budget sheet', null)).toBe(true);
});

test('matches unassigned meeting actions however old, not long-deleted ones', () => {
  item('action:a', { source: 'action', title: 'Create the Slack channel for prompts', status: 'unassigned' }, 40);
  applyChanges(db, [
    {
      table: 'items',
      id: 'action:b',
      profile: 'work',
      updated_at: NOW - 40 * DAY,
      deleted: true,
      fields: { status: 'unassigned', title: 'Book the offsite venue' },
    } as Change,
  ]);
  const seen = seenItems(db, 'work', NOW);
  expect(seen.known('slack:x', 'Create Slack channel for prompts', 'Kim')).toBe(true);
  expect(seen.known('slack:y', 'Book offsite venue', null)).toBe(false);
});

test('matches a text-only item by its shown title', () => {
  item('job:1', { source: 'job', title: null, text: 'Send the deck\nto Ada' });
  const seen = seenItems(db, 'work', NOW);
  expect(seen.known('slack:x', 'Send the deck', null)).toBe(true);
});
