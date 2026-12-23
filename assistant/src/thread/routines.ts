import type { Database } from 'bun:sqlite';
import { type Profile, stmt } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { nextRun } from '../../../shared/tasks/schedule.js';
import { readJson, type RoutineCard } from './card.js';
import { saveRow, stateOf } from './rows.js';

type Tapped = {
  id: string;
  profile: Profile;
  kind: string;
  state: string;
  step: string | null;
  item_id: string | null;
};

// Saves the routine of a proposal I tapped Start on. Its id comes from the row, so a second pass cannot make another.
function begin(db: Database, row: Tapped, now: number) {
  const card = readJson<RoutineCard>(row.step);
  const next = card?.schedule && card.prompt ? nextRun(card.schedule, now) : null;
  if (!card || next === null) {
    saveRow(db, row, { state: 'failed', error: 'The time of this routine has passed. Ask for it again.' }, now);
    return;
  }
  const id = `thread:${row.id}`;
  applyChanges(db, [
    {
      table: 'jobs',
      id,
      profile: row.profile,
      updated_at: now,
      fields: {
        name: card.name || 'Routine',
        prompt: card.prompt ?? '',
        schedule: card.schedule ?? '',
        quiet: card.quiet ? 1 : null,
        enabled: 1,
        next_run_at: next,
      },
    },
  ]);
  saveRow(db, row, { item_id: id }, now);
}

// Try again puts the routine first in line, as Run now does.
function again(db: Database, row: Tapped, now: number) {
  const job = stmt(db, 'SELECT field_times FROM jobs WHERE profile = ? AND id = ? AND deleted = 0').get(
    row.profile,
    row.item_id,
  ) as { field_times: string } | null;
  if (!job || !row.item_id) {
    saveRow(db, row, { state: 'failed', error: 'This routine was deleted.' }, now);
    return;
  }
  if (row.state === 'answering') return;
  const t = Math.max(now, (JSON.parse(job.field_times).next_run_at ?? 0) + 1);
  applyChanges(db, [
    { table: 'jobs', id: row.item_id, profile: row.profile, updated_at: t, fields: { next_run_at: now } },
  ]);
  saveRow(db, row, { state: 'answering', error: null }, now);
}

// Acts on what I tapped on routine cards: Start on a proposal and Try again on a run that failed.
export function routineTaps(db: Database, now = Date.now()) {
  const rows = stmt(
    db,
    "SELECT id, profile, kind, state, step, item_id FROM thread WHERE deleted = 0 AND ((kind = 'routine' AND state = 'started' AND item_id IS NULL) OR (kind = 'routine_run' AND state IN ('asked', 'answering')))",
  ).all() as Tapped[];
  for (const row of rows) (row.kind === 'routine' ? begin : again)(db, row, now);
}

const ERROR_CHARS = 500;

type Ran = { status: string; output: string; skipped: boolean; nothingNew: boolean };

// A routine that found something or failed gets one row, which its next runs update, so an hourly one cannot fill the
// thread. A run with nothing to say only clears a failure. A job without a schedule is a Slack command, answered in Slack.
export function routineRan(
  db: Database,
  job: { id: string; profile: Profile; name: string | null; schedule: string | null; repo: string | null },
  out: Ran,
  now: number,
) {
  if (!job.schedule) return;
  const row = { id: `routine:${job.id}`, profile: job.profile };
  const state = stateOf(db, row.profile, row.id);
  const card = { kind: 'routine_run', text: job.name ?? 'Routine', item_id: job.id };
  if (out.skipped) {
    if (state === 'answering') saveRow(db, row, { state: 'failed', error: 'Its last run is still open.' }, now);
  } else if (out.status !== 'ok') {
    const error = out.output.slice(0, ERROR_CHARS);
    saveRow(db, row, { ...card, at: now, state: 'failed', answer: null, error }, now, false);
  } else if (!job.repo && !out.nothingNew) {
    saveRow(db, row, { ...card, at: now, state: 'done', answer: out.output, error: null }, now, false);
  } else if (state === 'failed' || state === 'answering') {
    const answer = job.repo ? out.output : 'It ran again and found nothing to report.';
    saveRow(db, row, { state: 'done', answer, error: null }, now);
  }
}
