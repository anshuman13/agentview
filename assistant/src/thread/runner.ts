import type { Database } from 'bun:sqlite';
import type { Profile } from '../core/db.js';
import { logError } from '../core/once.js';
import { stateOf } from './rows.js';

const PROFILES: Profile[] = ['work', 'personal'];
// How long a stopped run may take to end before the next row starts.
export const GRACE_MS = 15_000;

export const stopped = (signal: AbortSignal, grace: number) =>
  new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => setTimeout(() => reject(new Error('Stopped')), grace)),
  );

export type Running = Map<Profile, { id: string; stop: AbortController }>;

// Runs the rows `next` gives, one at a time per profile. `run` keeps its row in `running` while it works on it, so a
// wake stops the run of a row that is no longer being answered.
export function threadRunner<Row>(
  db: () => Database,
  label: string,
  next: (db: Database, profile: Profile) => Row | null,
  run: (row: Row, running: Running) => Promise<void>,
) {
  const busy = new Map<Profile, Promise<void>>();
  const running: Running = new Map();

  async function drain(profile: Profile) {
    for (let row = next(db(), profile); row; row = next(db(), profile)) await run(row, running);
  }

  return {
    wake() {
      for (const [profile, r] of running) if (stateOf(db(), profile, r.id) !== 'answering') r.stop.abort();
      for (const profile of PROFILES) {
        if (busy.has(profile)) continue;
        const work = drain(profile)
          .catch((err) => logError(label, err))
          .finally(() => busy.delete(profile));
        busy.set(profile, work);
      }
    },
    idle: async () => {
      await Promise.all(busy.values());
    },
  };
}
