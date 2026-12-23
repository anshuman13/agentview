// The stub's routines: one that is due runs and ends as in assistant/src/jobs/jobs.ts, without an agent. A run takes two
// steps of POST /stub/pace.
import { randomUUID } from 'node:crypto';
import type { Database } from 'bun:sqlite';
import { applyChanges } from '../../assistant/src/core/sync';
import { nextRun } from '../../shared/tasks/schedule';
import { paceMs } from './prompt';

type Job = {
  id: string;
  profile: string;
  schedule: string | null;
  prompt: string | null;
  enabled: number;
  next_run_at: number | null;
  repo: string | null;
};

const all = (db: Database) =>
  db
    .prepare('SELECT id, profile, schedule, prompt, enabled, next_run_at, repo FROM jobs WHERE deleted = 0')
    .all() as Job[];

const said = (j: Job) =>
  j.repo
    ? `Started routine/${j.id} in ${j.repo.split('/').pop()}`
    : `All read, and nothing needs you. This was asked: ${j.prompt?.trim().split('\n')[0]}`;

const plan = (db: Database, j: Job, next: number | null) =>
  applyChanges(db, [
    {
      table: 'jobs',
      id: j.id,
      profile: j.profile,
      updated_at: Date.now(),
      fields: next === null ? { next_run_at: null, enabled: 0 } : { next_run_at: next },
    },
  ]);

function run(db: Database, j: Job) {
  const [id, started] = [randomUUID(), Date.now()];
  const save = (fields: Record<string, string | number | null>) =>
    applyChanges(db, [{ table: 'runs', id, profile: j.profile, updated_at: Date.now(), fields }]);
  save({ job_id: j.id, started_at: started, status: 'running' });
  setTimeout(() => {
    save({ finished_at: Date.now(), status: 'ok', output: said(j), cost: j.repo ? null : 0.04 });
    const now = all(db).find((o) => o.id === j.id && o.profile === j.profile);
    if (now?.next_run_at === j.next_run_at) plan(db, now, now.enabled ? nextRun(now.schedule, Date.now()) : null);
  }, paceMs() * 2);
}

const started = new Set<string>();

// Plans the routines without a next run and starts those that are due. The hub does this once a minute, the stub at
// each sync.
export function tickRoutines(db: Database) {
  for (const j of all(db)) {
    if (j.next_run_at === null) {
      const next = j.enabled ? nextRun(j.schedule, Date.now()) : null;
      if (next !== null) plan(db, j, next);
      continue;
    }
    const due = `${j.profile}:${j.id}:${j.next_run_at}`;
    if (j.next_run_at > Date.now() || !j.prompt?.trim() || started.has(due)) continue;
    started.add(due);
    setTimeout(() => run(db, j), paceMs());
  }
}
