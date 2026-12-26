import type { Database } from 'bun:sqlite';
import { ask, connectedServers } from '../core/claude.js';
import { logError, loop } from '../core/once.js';
import type { Change } from '../core/sync.js';
import { verifyLimit } from '../../../server/src/agent/claude/accounts.js';
import { MIN } from '../../../shared/time.js';
import { answer, ANSWER_MS, type AnswerDeps, Failure } from './answer.js';
import { jobRunner } from './jobs.js';
import { routineTaps } from './routines.js';
import { nextQuestion, pruneThread, type Question, saveRow, stateOf } from './rows.js';
import { lookOver } from '../focus/judge.js';
import { GRACE_MS, type Running, stopped, threadRunner } from './runner.js';

const MAX_TRIES = 2;

function failure(err: unknown) {
  if (err instanceof Failure) return { error: err.message, until: err.until };
  logError('thread', err);
  return { error: 'Mordin could not answer this.', until: null };
}

// Answers the questions of the thread, one at a time per profile.
export function answerer(
  db: () => Database,
  deps: AnswerDeps,
  { limit = ANSWER_MS, grace = GRACE_MS, handed }: { limit?: number; grace?: number; handed?: () => void } = {},
) {
  // Saves only while the row is still being answered, so whatever comes after Stop, Try again or a delete is dropped.
  const save = (row: Question, fields: Record<string, string | number | null>) => {
    if (stateOf(db(), row.profile, row.id) === 'answering') saveRow(db(), row, fields, Date.now());
  };
  const fail = (row: Question, error: string, until: number | null = null) =>
    save(row, { state: 'failed', step: null, error, until });

  async function run(row: Question, running: Running) {
    const tries = row.state === 'answering' ? (row.tries ?? 1) + 1 : 1;
    if (tries > MAX_TRIES) {
      fail(row, 'Mordin was restarted twice while answering this.');
      return;
    }
    let step = 'Thinking…';
    const fresh = { answer: null, sources: null, error: null, until: null };
    saveRow(db(), row, { state: 'answering', tries, step, ...fresh }, Date.now());
    const stop = new AbortController();
    running.set(row.profile, { id: row.id, stop });
    const timer = setTimeout(() => {
      try {
        fail(row, 'This took longer than 3 minutes, so Mordin stopped.');
      } catch (err) {
        logError('thread', err);
      }
      stop.abort();
    }, limit);
    const onStep = (next: string) => {
      if (next === step) return;
      step = next;
      save(row, { step });
    };
    try {
      const out = await Promise.race([answer(db(), row, deps, stop.signal, onStep), stopped(stop.signal, grace)]);
      if ('handed' in out) {
        save(row, out.handed);
        handed?.();
      } else save(row, { state: 'done', step: null, answer: out.answer, sources: JSON.stringify(out.sources) });
    } catch (err) {
      if (stop.signal.aborted) return;
      const { error, until } = failure(err);
      fail(row, error, until);
    } finally {
      clearTimeout(timer);
      running.delete(row.profile);
    }
  }

  return threadRunner(db, 'thread', nextQuestion, run);
}

let live: { wake(): void } | null = null;

export function threadPushed(changes: Change[]) {
  if (changes.some((c) => c?.table === 'thread')) live?.wake();
}

// The tick picks up what a restart cut off and what a locked database held back.
export function startThread(db: () => Database) {
  const deps = { ask, servers: connectedServers, verify: verifyLimit };
  const jobs = jobRunner(db, deps);
  const told = () => void lookOver(db()).catch((err) => logError('focus', err));
  const handed = () => {
    jobs.wake();
    told();
  };
  const answers = answerer(db, deps, { handed });
  const all = {
    wake() {
      answers.wake();
      jobs.wake();
      routineTaps(db());
    },
  };
  live = all;
  loop(
    'thread',
    MIN,
    () => {
      pruneThread(db(), Date.now());
      all.wake();
    },
    true,
  );
}
