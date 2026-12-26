import { afterEach, expect, test } from 'bun:test';
import type { Account } from '../../../shared/protocol.js';
import { MIN } from '../../../shared/time.js';
import { markLimited } from '../../../server/src/agent/claude/accounts.js';
import { openDb, setMeta } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { fullAccounts } from './full.js';

const both: Account[] = ['main', 'alt'];
const now = Date.now();
const until = now + 60 * MIN;

afterEach(() => {
  for (const a of both) markLimited(a, 0);
});

test('says until when every account is full, and what waits for it in order', () => {
  const db = openDb(':memory:');
  markLimited('main', until);
  expect(fullAccounts(db, now, both)).toBeNull();
  markLimited('alt', until + MIN);
  const mark = (scan: string, since: number, account: Account) =>
    setMeta(db, `paused:${scan}:${account}`, JSON.stringify({ scan, reason: '', since, until }));
  mark('slack', now - 5 * MIN, 'main');
  mark('slack:personal', now - 8 * MIN, 'alt');
  mark('jobs:work', now - 9 * MIN, 'alt');
  const job = (id: string, name: string, at: number | null, provider: string | null = null) => ({
    table: 'jobs' as const,
    id,
    profile: 'work' as const,
    updated_at: now,
    fields: { name, prompt: 'Look', enabled: 1, next_run_at: at, provider },
  });
  applyChanges(db, [
    job('a', 'Stock report', now + 30 * MIN),
    job('b', 'Price check', now - 4 * MIN),
    job('c', 'Later than that', until + MIN),
    job('d', 'On Codex', now, 'codex'),
    {
      table: 'meetings',
      id: 'cal:1',
      profile: 'work',
      updated_at: now,
      fields: { title: 'Rollout review', starts_at: now - 40 * MIN, ends_at: now - 6 * MIN, people: '["Ada"]' },
    },
  ]);
  expect(fullAccounts(db, now, both)).toEqual({
    until,
    accounts: 2,
    waits: [
      { what: 'New messages in Slack', since: now - 8 * MIN },
      { what: 'Summary of Rollout review', since: now - 6 * MIN },
      { what: 'Price check', since: now - 4 * MIN },
      { what: 'Stock report', due: now + 30 * MIN },
    ],
  });
  expect(fullAccounts(db, until, both)).toBeNull();
});
