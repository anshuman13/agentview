import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { NotFound, parseObject } from '../../../shared/node/http.js';
import type { DeployEnv, DeployJob, DeployRecord, DeployStatus } from '../../../shared/protocol.js';
import { inside } from '../../../shared/util.js';
import { deployUrl } from '../settings.js';
import { workspaceDirs } from '../workspace/files.js';
import { execText } from '../execText.js';
import { allowed, compare, isProduction, readVersion } from './deployVersion.js';

// A version that was taken back is only known by the deploys around it, so more are read than the apps get.
const [READ, SHOWN] = [50, 10];
const FINAL = ['success', 'failure', 'error', 'inactive'];

type App = { project: string; dir: string; envs: { name: string; defaultBranchOnly: boolean }[] };
type Node = {
  databaseId: number;
  commitOid: string;
  commit: { messageHeadline: string } | null;
  ref: { name: string } | null;
  createdAt: string;
  creator: { login: string } | null;
  latestStatus: { state: string; description: string | null; logUrl: string | null } | null;
};
type Status = { id: number; state: string; description: string | null; log_url: string | null; created_at: string };

const run = async (cmd: string, args: string[], cwd: string, input = '') =>
  (await execText(cmd, args, { cwd, timeout: 20_000, maxBuffer: 16 * 1024 * 1024, input })).trim();

export function parseApp(text: string) {
  const project = text.match(/^project:\s*["']?([\w.-]+)/m)?.[1];
  const envs: App['envs'] = [];
  const block = text.split(/^environments:\s*$/m)[1]?.split(/^[a-z_]+:/m)[0] ?? '';
  for (const line of block.split('\n')) {
    const name = line.match(/^\s*-\s*name:\s*["']?([^"'\s#]+)/)?.[1];
    if (name) envs.push({ name, defaultBranchOnly: false });
    else if (/^\s*default_branch_only:\s*true/.test(line) && envs.length)
      envs[envs.length - 1].defaultBranchOnly = true;
  }
  return project ? { project, envs } : null;
}

const subdirs = async (dir: string) =>
  (await readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
    .map((d) => path.join(dir, d.name));

async function findApps(root: string) {
  const level1 = await subdirs(root);
  const level2 = (await Promise.all(level1.map(subdirs))).flat();
  const apps = await Promise.all(
    [root, ...level1, ...level2].map(async (dir) => {
      for (const f of ['app.yaml', 'app.yml']) {
        const app = parseApp(await readFile(path.join(dir, '.deploy', f), 'utf8').catch(() => ''));
        if (app) return { ...app, dir };
      }
      return null;
    }),
  );
  return apps.filter((a): a is App => a !== null);
}

// A folder with nothing to deploy, which the background poll skips quietly.
class NoApp extends Error {}

async function context(cwd: string, want: string | null) {
  const root = await run('git', ['rev-parse', '--show-toplevel'], cwd).catch(() => {
    throw new NoApp('This chat is not in a git repo');
  });
  const apps = await findApps(root);
  if (!apps.length) throw new NoApp(`${path.basename(root)} has no deploy app (no .deploy/app.yaml)`);
  const score = (a: App) => (inside(cwd, a.dir) ? a.dir.length : 0);
  apps.sort((a, b) => score(b) - score(a));
  const app = apps.find((a) => a.project === want) ?? apps[0];
  if (!app.envs.length) throw new Error(`${app.project} lists no environments in .deploy/app.yaml`);
  const remote = await run('git', ['remote', 'get-url', 'origin'], root).catch(() => '');
  const repo = remote.match(/github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/)?.[1];
  if (!repo) throw new Error('The repo has no GitHub origin remote, which the deploy service deploys from');
  return { apps, app, repo };
}

const deploymentUrl = (repo: string, project: string, id: number) =>
  `${deployUrl()}/repo/${repo.split('/')[1]}/project/${project}/deployments/${id}`;

const record = (n: Node, repo: string, project: string): DeployRecord => ({
  id: n.databaseId,
  sha: n.commitOid,
  ref: n.ref?.name ?? '',
  state: (n.latestStatus?.state ?? 'pending').toLowerCase(),
  description: n.latestStatus?.description ?? '',
  at: n.createdAt,
  by: n.creator?.login ?? '',
  url: n.latestStatus?.logUrl || deploymentUrl(repo, project, n.databaseId),
});

// The version to put back, and the later ones that were taken back once, by when they went out. `ran` is what succeeded,
// newest first, from the version that runs now. Going back to a version takes back all that went out after it.
function earlier(ran: DeployRecord[]) {
  const line: DeployRecord[] = [];
  const taken = new Map<string, DeployRecord>();
  for (const d of [...ran].reverse()) {
    const at = line.findIndex((v) => v.sha === d.sha);
    taken.delete(d.sha);
    if (at < 0) line.push(d);
    else for (const v of line.splice(at + 1)) taken.set(v.sha, v);
  }
  const to = line.at(-2) ?? null;
  const skipped = to ? [...taken.values()].filter((v) => ran.indexOf(v) < ran.indexOf(to)) : [];
  return { rollbackTo: to, skipped: skipped.map((v) => v.at) };
}

export function summarize(
  name: string,
  project: string,
  defaultBranchOnly: boolean,
  history: DeployRecord[],
): DeployEnv {
  const i = history.findIndex((d) => d.state === 'success');
  const deployed = history[i] ?? null;
  const ran = deployed ? history.slice(i).filter((d) => ['success', 'inactive'].includes(d.state)) : [];
  const label = name.replace(`${project}/`, '');
  return {
    name,
    label,
    production: isProduction(label),
    defaultBranchOnly,
    deployed,
    latest: history[0] ?? null,
    ...earlier(ran),
    history: history.slice(0, SHOWN),
    behind: null,
    changes: [],
  };
}

async function history(cwd: string, repo: string, envs: string[]) {
  const [owner, name] = repo.split('/');
  const fields =
    'databaseId commitOid commit { messageHeadline } ref { name } createdAt creator { login } latestStatus { state description logUrl }';
  const parts = envs.map(
    (e, i) =>
      `e${i}: deployments(environments: [${JSON.stringify(e)}], first: ${READ}, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { ${fields} } }`,
  );
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { name target { oid } } ${parts.join(' ')} } }`;
  const out = JSON.parse(
    await run('gh', ['api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`], cwd),
  );
  const main = out.data.repository.defaultBranchRef as { name: string; target: { oid: string } } | null;
  if (!main) throw new Error('GitHub did not say what is on the main branch');
  return {
    main: { sha: main.target.oid, branch: main.name },
    nodes: envs.map((_, i) => out.data.repository[`e${i}`].nodes as Node[]),
  };
}

async function deployStatus(cwd: string, want: string | null): Promise<DeployStatus> {
  const { apps, app, repo } = await context(cwd, want);
  const { main, nodes } = await history(
    cwd,
    repo,
    app.envs.map((e) => e.name),
  );
  return {
    apps: apps.map((a) => a.project),
    app: app.project,
    repo,
    serviceUrl: `${deployUrl()}/repo/${repo.split('/')[1]}/project/${app.project}`,
    head: main,
    envs: app.envs.map((e, i) =>
      summarize(
        e.name,
        app.project,
        e.defaultBranchOnly,
        nodes[i].map((n) => record(n, repo, app.project)),
      ),
    ),
  };
}

export async function detectDeployUrl() {
  const apps = (await Promise.all(workspaceDirs().map(findApps))).flat();
  for (const app of apps.slice(0, 5)) {
    try {
      const { repo } = await context(app.dir, app.project);
      const [nodes] = (await history(app.dir, repo, [app.envs[0].name])).nodes;
      const base = nodes.map((n) => n.latestStatus?.logUrl?.match(/^(https?:\/\/[^/]+)\/repo\//)?.[1]).find(Boolean);
      if (base) return base;
    } catch {
      // This app's repo may be unreachable or have no deployments: try the next one.
    }
  }
  return '';
}

// The status with what main has and each environment has not.
async function pageStatus(cwd: string, want: string | null): Promise<DeployStatus> {
  const status = await deployStatus(cwd, want);
  const envs = status.envs.map(async (e) => {
    const news = e.deployed && (await compare(cwd, status.repo, e.deployed.sha, status.head.sha));
    return news ? { ...e, behind: news.count, changes: news.changes } : e;
  });
  return { ...status, envs: await Promise.all(envs) };
}

async function version(cwd: string, params: URLSearchParams) {
  const { app, repo } = await context(cwd, params.get('app'));
  const known = app.envs.find((e) => e.name === params.get('env'));
  if (!known) throw new Error(`Unknown environment: ${params.get('env')}`);
  const [nodes] = (await history(cwd, repo, [known.name])).nodes;
  const records = nodes.map((n) => record(n, repo, app.project));
  const env = summarize(known.name, app.project, known.defaultBranchOnly, records);
  const now = nodes.find((n) => n.databaseId === env.deployed?.id);
  const runs = now ? { sha: now.commitOid, title: now.commit?.messageHeadline ?? now.commitOid.slice(0, 7) } : null;
  return readVersion(cwd, repo, env, runs, (params.get('ref') ?? '').trim());
}

// Status for the background inbox: null when the repo has no deploy app, so the poll skips it quietly.
export async function deployWatch(cwd: string) {
  if (!deployUrl()) return null;
  return deployStatus(cwd, null).catch((err) => {
    if (err instanceof NoApp) return null;
    throw err;
  });
}

const jobs = new Map<string, DeployJob>();

function addStatuses(job: DeployJob, seen: Set<number>, statuses: Status[]) {
  for (const s of statuses.reverse()) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    job.lines.push(
      `${new Date(s.created_at).toLocaleTimeString()} ${s.state}${s.description ? `: ${s.description}` : ''}`,
    );
    if (s.log_url) job.url = s.log_url;
    if (FINAL.includes(s.state)) Object.assign(job, { done: true, ok: s.state === 'success' });
  }
}

async function follow(cwd: string, repo: string, id: number, job: DeployJob) {
  const seen = new Set<number>();
  const until = Date.now() + 60 * 60_000;
  try {
    while (!job.done && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 5000));
      const statuses: unknown = await run('gh', ['api', `repos/${repo}/deployments/${id}/statuses?per_page=100`], cwd)
        .then(JSON.parse)
        .catch((err: Error) => {
          job.lines.push(err.message);
          return [];
        });
      if (!Array.isArray(statuses)) throw new Error('GitHub returned an unexpected deployment status');
      addStatuses(job, seen, statuses as Status[]);
    }
    if (!job.done)
      Object.assign(job, {
        done: true,
        lines: [...job.lines, 'Stopped following after an hour, see the deploy service'],
      });
  } finally {
    setTimeout(() => jobs.delete(job.id), 60 * 60_000);
  }
}

async function start(cwd: string, repo: string, project: string, env: string, sha: string, label: string) {
  const body = {
    ref: sha,
    environment: env,
    required_contexts: [],
    auto_merge: false,
    payload: { velo_project: project, branch: null },
  };
  const created = JSON.parse(
    await run('gh', ['api', '-X', 'POST', `repos/${repo}/deployments`, '--input', '-'], cwd, JSON.stringify(body)),
  );
  if (!created.id) throw new Error(created.message ?? 'GitHub did not create the deployment');
  const job: DeployJob = {
    id: randomUUID(),
    lines: [
      `Created deployment ${created.id}: ${created.sha.slice(0, 8)} (${label}) to ${env}`,
      'Waiting for the deploy service...',
    ],
    done: false,
    ok: false,
    url: deploymentUrl(repo, project, created.id),
  };
  jobs.set(job.id, job);
  follow(cwd, repo, created.id, job).catch((err: Error) => {
    Object.assign(job, { done: true, ok: false, lines: [...job.lines, err.message] });
  });
  return job;
}

async function runDeploy(cwd: string, body: Record<string, unknown>) {
  const { app, repo } = await context(cwd, String(body.app ?? ''));
  const env = app.envs.find((e) => e.name === body.env);
  if (!env) throw new Error(`Unknown environment: ${String(body.env)}`);
  const ref = String(body.ref ?? '').trim();
  if (!ref) throw new Error('No branch or commit given');
  const label = env.name.replace(`${app.project}/`, '');
  const place = { label, production: isProduction(label), defaultBranchOnly: env.defaultBranchOnly };
  const { sha, name } = await allowed(cwd, repo, place, ref, String(body.sha ?? ''));
  return start(cwd, repo, app.project, env.name, sha, name);
}

async function rollback(cwd: string, body: Record<string, unknown>) {
  const status = await deployStatus(cwd, String(body.app ?? ''));
  const env = status.envs.find((e) => e.name === body.env);
  if (!env?.deployed || !env.rollbackTo) throw new Error('No earlier successful deploy to roll back to');
  if (body.sha !== env.rollbackTo.sha) throw new Error('The deploy history changed, refresh and try again');
  return start(
    cwd,
    status.repo,
    status.app,
    env.name,
    env.rollbackTo.sha,
    `rollback from ${env.deployed.sha.slice(0, 8)}`,
  );
}

export async function deployRoute(cwd: string, method: string, url: URL, body: () => Promise<string>) {
  const route = url.pathname.slice('/api/deploy/'.length);
  if (route === 'status') return pageStatus(cwd, url.searchParams.get('app'));
  if (route === 'version') return version(cwd, url.searchParams);
  if (route.startsWith('job/')) {
    const job = jobs.get(route.slice(4));
    if (!job) throw new NotFound('Deploy job not found');
    return job;
  }
  if (method !== 'POST') throw new NotFound(`Unknown deploy route: ${route}`);
  const data = parseObject(await body());
  if (route === 'run') return runDeploy(cwd, data);
  if (route === 'rollback') return rollback(cwd, data);
  throw new NotFound(`Unknown deploy route: ${route}`);
}
