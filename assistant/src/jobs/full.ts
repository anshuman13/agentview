import type { Database } from 'bun:sqlite';
import type { Account } from '../../../shared/protocol.js';
import type { FullAccounts, FullWait } from '../../../shared/hub/types.js';
import { limitedUntil, loggedInAccounts } from '../../../server/src/agent/claude/accounts.js';
import { ACCOUNT_OF } from '../calendar/calendar.js';
import type { Profile } from '../core/db.js';
import { pausedScans } from '../core/claude.js';
import { dueMeetings } from '../meetings/transcripts.js';

// What a scan reads, as the row says it. Jobs have rows of their own.
const SCANS: Record<string, string> = {
  slack: 'New messages in Slack',
  gmail: 'New mail',
  calendar: 'New meetings in the calendar',
  donecheck: 'Check for finished tasks',
};

const at = (w: FullWait) => w.since ?? w.due ?? 0;

function waitsOf(db: Database, now: number, until: number): FullWait[] {
  const scans = new Map<string, FullWait>();
  for (const p of pausedScans(db, now)) {
    const what = SCANS[p.scan.split(':')[0]];
    const since = p.since ?? now;
    // One row for both profiles, from the first that began to wait.
    if (what && since < (scans.get(what)?.since ?? Infinity)) scans.set(what, { what, since });
  }
  const meetings = (Object.keys(ACCOUNT_OF) as Profile[]).flatMap((p) =>
    dueMeetings(db, p, now).map((m) => ({ what: `Summary of ${m.title}`, since: m.ends_at })),
  );
  const jobs = db
    .prepare(
      "SELECT name, next_run_at FROM jobs WHERE deleted = 0 AND next_run_at IS NOT NULL AND next_run_at <= ? AND TRIM(COALESCE(prompt, '')) <> '' AND COALESCE(provider, '') IN ('', 'claude')",
    )
    .all(until) as { name: string | null; next_run_at: number }[];
  const runs = jobs.map(({ name, next_run_at: t }) => ({
    what: name ?? 'Routine',
    ...(t <= now ? { since: t } : { due: t }),
  }));
  return [...scans.values(), ...meetings, ...runs].sort((a, b) => at(a) - at(b));
}

// Null while an account has room.
export function fullAccounts(
  db: Database,
  now = Date.now(),
  accounts: Account[] = loggedInAccounts(),
): FullAccounts | null {
  const until = Math.min(...accounts.map(limitedUntil));
  if (!accounts.length || until <= now) return null;
  return { until, accounts: accounts.length, waits: waitsOf(db, now, until) };
}
