// The stub's deploys: production runs the head of the stub's commit graph, staging is four changes behind it and test
// is being deployed. main gets a change while the first question about it is open, so the first deploy is refused.
import type { DeployChange, DeployJob, DeployRecord, DeployStatus, DeployVersion } from '../../shared/protocol';
import { summarize } from '../../server/src/integrations/deploy';

const HOUR = 3_600_000;
const full = (hash: string) => hash.padEnd(40, '0');
const HEAD = full('abc1234');
const MOVED = full('fed9876');
const STAGING = full('b2b2b2b');
const OLDER = full('a0a0a0a');

const record = (id: number, sha: string, state: string, hours: number, by: string, description = ''): DeployRecord => ({
  id,
  sha,
  ref: 'main',
  state,
  description,
  at: new Date(Date.now() - hours * HOUR).toISOString(),
  by,
  url: `https://deploy.example.com/shop/${id}`,
});

let moved = false;
const main = () => (moved ? MOVED : HEAD);

// What main has and each deployed commit has not, newest first.
function changesSince(sha: string): DeployChange[] {
  const change = (title: string, by: string, hours: number) => ({
    title,
    by,
    at: new Date(Date.now() - hours * HOUR).toISOString(),
  });
  const later = moved ? [change('Wait twice as long for a slow page', 'grace', 0.01)] : [];
  if (sha === HEAD) return later;
  return [
    ...later,
    change('Keep the user signed in for an hour after login', 'ada', 1),
    change('Add a test', 'grace', 2),
    change('Merge branch feature/search into main', 'ada', 30),
    change('Show the branch in the header', 'grace', 80),
  ];
}

function env(name: string, production: boolean, history: DeployRecord[]) {
  const deployed = history.find((d) => d.state === 'success') ?? null;
  return {
    ...summarize(`shop/${name}`, 'shop', production, history),
    behind: deployed && changesSince(deployed.sha).length,
    changes: deployed ? changesSince(deployed.sha) : [],
  };
}

export const deployStatus = (): DeployStatus => ({
  apps: ['shop'],
  app: 'shop',
  repo: 'o/r',
  serviceUrl: 'https://deploy.example.com/shop',
  head: { sha: main(), branch: 'main' },
  envs: [
    env('prod', true, [record(31, HEAD, 'success', 0.5, 'ada'), record(28, STAGING, 'inactive', 70, 'grace')]),
    // The version of 60 hours ago was taken back.
    env('staging', false, [
      record(27, STAGING, 'success', 49, 'grace'),
      record(25, full('d3d3d3d'), 'inactive', 60, 'ada'),
      record(24, STAGING, 'inactive', 120, 'grace'),
      record(22, OLDER, 'inactive', 190, 'ada'),
    ]),
    env('test', false, [
      record(32, HEAD, 'in_progress', 0.03, 'grace', 'Starting the new version, 2 of 3'),
      record(26, STAGING, 'success', 51, 'grace'),
      record(21, OLDER, 'inactive', 200, 'ada'),
    ]),
  ],
});

const refusal = (error: string) => ({ body: { error }, status: 500 });
const envOf = (name?: string | null) => deployStatus().envs.find((e) => e.name === name);
const BRANCH = full('c4c4c4c');

function version(name: string | null, ref: string) {
  const e = envOf(name);
  if (!e) return refusal('Unknown environment');
  const isMain = ref === 'main';
  if (!isMain && e.production) return refusal(`Nothing was sent. Only main goes to ${e.label}.`);
  const news = isMain ? `${e.behind} changes` : ref;
  const checks = isMain ? 'All 5 checks passed.' : '2 of 5 checks failed: Tests, Types.';
  const body: DeployVersion = {
    ref,
    sha: isMain ? main() : BRANCH,
    question: `Deploy ${news} to ${e.label}?`,
    detail: `This puts ${news} on ${e.label}. It replaces "Merge the header". ${checks}`,
  };
  return { body, status: 200 };
}

function run(body: string) {
  const { env, ref, sha } = JSON.parse(body || '{}') as { env?: string; ref?: string; sha?: string };
  if (ref !== 'main')
    return envOf(env)?.production
      ? refusal('Nothing was sent. Only main goes to prod.')
      : { body: deployJob(), status: 200 };
  moved = true;
  return sha === main()
    ? { body: deployJob(), status: 200 }
    : refusal('Nothing was sent. main got 1 more change since you looked.');
}

// `version` and `run` answer as the server does: only main goes to production, and only as the question showed it.
export function deployAct(method: string, u: URL, body: string) {
  const asked = u.searchParams;
  if (u.pathname === '/api/deploy/version') return version(asked.get('env'), asked.get('ref') || 'main');
  return method === 'POST' && u.pathname === '/api/deploy/run' ? run(body) : null;
}

// A deploy or rollback that was started runs until the stub stops.
export const deployJob = (): DeployJob => ({
  id: 'deploy-1',
  lines: ['Building the image', 'Pushing the image', 'Starting the new version, 2 of 3'],
  done: false,
  ok: false,
  url: 'https://deploy.example.com/shop/33',
});
