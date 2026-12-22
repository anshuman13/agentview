// The stub's deploys: production runs the head of the stub's commit graph, staging is four commits behind it and test
// is being deployed.
import type { DeployJob, DeployRecord, DeployStatus } from '../../shared/protocol';

const HOUR = 3_600_000;
const full = (hash: string) => hash.padEnd(40, '0');
const HEAD = full('abc1234');
export const STAGING = full('b2b2b2b');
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

function env(name: string, defaultBranchOnly: boolean, history: DeployRecord[]) {
  const deployed = history.find((d) => d.state === 'success') ?? null;
  const rollbackTo = history.find((d) => d.state === 'inactive') ?? null;
  return {
    name: `shop/${name}`,
    label: name,
    defaultBranchOnly,
    deployed,
    latest: history[0] ?? null,
    rollbackTo,
    history,
  };
}

export const deployStatus = (): DeployStatus => ({
  apps: ['shop'],
  app: 'shop',
  repo: 'o/r',
  serviceUrl: 'https://deploy.example.com/shop',
  head: { sha: HEAD, branch: 'main' },
  envs: [
    env('prod', true, [record(31, HEAD, 'success', 0.5, 'ada'), record(28, STAGING, 'inactive', 70, 'grace')]),
    env('staging', false, [record(27, STAGING, 'success', 49, 'grace'), record(22, OLDER, 'inactive', 190, 'ada')]),
    env('test', false, [
      record(32, HEAD, 'in_progress', 0.03, 'grace', 'Starting the new version, 2 of 3'),
      record(26, STAGING, 'success', 51, 'grace'),
      record(21, OLDER, 'inactive', 200, 'ada'),
    ]),
  ],
});

// The four commits of the graph that production has and staging has not.
export const waitingCommits = () => [
  { hash: HEAD, subject: 'Keep the user signed in for an hour after login', at: Date.now() - HOUR },
  { hash: full('def5678'), subject: 'Add a test', at: Date.now() - 2 * HOUR },
  { hash: full('e1e1e1e'), subject: 'Merge branch feature/search into main', at: Date.now() - 30 * HOUR },
  { hash: full('f0f0f0f'), subject: 'Show the branch in the header', at: Date.now() - 80 * HOUR },
];

// A deploy or rollback that was started runs until the stub stops.
export const deployJob = (): DeployJob => ({
  id: 'deploy-1',
  lines: ['Building the image', 'Pushing the image', 'Starting the new version, 2 of 3'],
  done: false,
  ok: false,
  url: 'https://deploy.example.com/shop/33',
});
