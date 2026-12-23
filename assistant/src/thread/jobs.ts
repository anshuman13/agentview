import type { Database } from 'bun:sqlite';
import { type Profile, stmt } from '../core/db.js';
import { logError } from '../core/once.js';
import { MIN } from '../../../shared/time.js';
import { type AnswerDeps, Failure } from './answer.js';
import { type JobCard, newCard, readJson } from './card.js';
import { workOn } from './jobRun.js';
import { type Question, saveRow, stateOf } from './rows.js';

export const JOB_MS = 20 * MIN;
const PROFILES: Profile[] = ['work', 'personal'];
const MAX_TRIES = 2;
const GRACE_MS = 15_000;

type JobRow = Question & { step: string | null; answer: string | null };

const nextJob = (db: Database, profile: Profile) =>
  stmt(
    db,
    "SELECT id, profile, COALESCE(text, '') AS text, COALESCE(at, updated_at) AS at, state, tries, step, answer FROM thread WHERE profile = ? AND deleted = 0 AND kind = 'job' AND state IN ('asked', 'answering') ORDER BY at, id LIMIT 1",
  ).get(profile) as JobRow | null;

const cardOf = (row: JobRow): JobCard => ({ ...newCard(row.text.slice(0, 60)), ...readJson<JobCard>(row.step) });

// The card a run starts with: after a question it goes on from there, else it begins again.
function startCard(card: JobCard, cut: boolean, reply: string): JobCard {
  const next = { ...card, now: null, ended_at: null, session: null, started_at: card.started_at ?? Date.now() };
  if (card.ask) return { ...next, ask: null, said: [...card.said, { ask: card.ask.text, reply }] };
  return {
    ...next,
    steps: card.steps.map((s) => ({ ...s, done: false })),
    ...(!cut && { spent: 0, started_at: Date.now() }),
  };
}

// Marks the job as running and gives the card of the run, or null when no run is due.
function begin(db: Database, row: JobRow): JobCard | null {
  const old = cardOf(row);
  const cut = row.state === 'answering';
  const reply = row.answer?.trim() ?? '';
  // Try again on a job stopped at its question asks it again.
  if (old.ask && !reply) {
    saveRow(db, row, { state: 'waiting' }, Date.now());
    return null;
  }
  const tries = cut ? (row.tries ?? 1) + 1 : 1;
  if (tries > MAX_TRIES) {
    const error = 'Mordin was restarted twice during this job.';
    saveRow(db, row, { state: 'failed', error, until: null }, Date.now());
    return null;
  }
  const card = startCard(old, cut, reply);
  const fresh = { answer: null, sources: null, error: null, until: null };
  saveRow(db, row, { state: 'answering', tries, step: JSON.stringify(card), ...fresh }, Date.now());
  return card;
}

function failure(err: unknown) {
  if (err instanceof Failure) return { error: err.message, until: err.until };
  logError('thread job', err);
  return { error: 'Mordin could not finish this.', until: null };
}

const stopped = (signal: AbortSignal, grace: number) =>
  new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => setTimeout(() => reject(new Error('Stopped')), grace)),
  );

// Runs the jobs of the thread, one at a time per profile and beside its questions.
export function jobRunner(db: () => Database, deps: AnswerDeps, { limit = JOB_MS, grace = GRACE_MS } = {}) {
  const busy = new Map<Profile, Promise<void>>();
  const running = new Map<Profile, { id: string; stop: AbortController }>();

  async function run(row: JobRow) {
    const card = begin(db(), row);
    if (!card) return;
    const stop = new AbortController();
    running.set(row.profile, { id: row.id, stop });
    // After Stop, the time limit or a delete, nothing of this run is saved any more.
    const save = (fields: Record<string, string | number | null>) => {
      if (!stop.signal.aborted && stateOf(db(), row.profile, row.id) === 'answering')
        saveRow(db(), row, { ...fields, step: JSON.stringify(card) }, Date.now());
    };
    const from = Date.now();
    const left = limit - card.spent;
    const timer = setTimeout(() => {
      try {
        card.now = null;
        save({ state: 'failed', error: 'This took longer than 20 minutes, so Mordin stopped.', until: null });
      } catch (err) {
        logError('thread job', err);
      }
      stop.abort();
    }, left);
    try {
      const work = workOn({ db: db(), row, card, left, signal: stop.signal }, deps, () => save({}));
      const out = await Promise.race([work, stopped(stop.signal, grace)]);
      card.now = null;
      if (out === 'asked') {
        card.spent += Date.now() - from;
        save({ state: 'waiting' });
      } else {
        card.ended_at = Date.now();
        save({ state: 'done', answer: out.answer, sources: JSON.stringify(out.sources) });
      }
    } catch (err) {
      if (stop.signal.aborted) return;
      card.now = null;
      save({ state: 'failed', ...failure(err) });
    } finally {
      clearTimeout(timer);
      running.delete(row.profile);
    }
  }

  async function drain(profile: Profile) {
    for (let row = nextJob(db(), profile); row; row = nextJob(db(), profile)) await run(row);
  }

  return {
    wake() {
      for (const [profile, r] of running) if (stateOf(db(), profile, r.id) !== 'answering') r.stop.abort();
      for (const profile of PROFILES) {
        if (busy.has(profile)) continue;
        const work = drain(profile)
          .catch((err) => logError('thread job', err))
          .finally(() => busy.delete(profile));
        busy.set(profile, work);
      }
    },
    idle: async () => {
      await Promise.all(busy.values());
    },
  };
}
