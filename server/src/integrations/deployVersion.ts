// What a deploy would send: read from GitHub, never from the chat's folder, and only what the question showed.
import type { DeployChange, DeployEnv, DeployVersion } from '../../../shared/protocol.js';
import { execText } from '../execText.js';
import { type Check, checkState } from './github.js';

type Commit = {
  oid: string;
  messageHeadline: string;
  statusCheckRollup: { state: string; contexts: { totalCount: number; nodes: Check[] } } | null;
};
type Target = { target: Partial<Commit> };
type Found = { main: { name: string; commit: Commit }; typed: Commit | null };
type Place = Pick<DeployEnv, 'label' | 'production' | 'defaultBranchOnly'>;
// `changes` is what the second commit has and the first has not, newest first; `lost` how many it is without.
type Compared = { count: number; lost: number; changes: DeployChange[] };

const MOST_CHANGES = 50;
const MOST_KEPT = 200;
const SHA = /^[0-9a-f]{40}$/;
const QUERY = `query($owner: String!, $name: String!, $ref: String!, $branch: String!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name target { ...V } } branch: ref(qualifiedName: $branch) { target { ...V } } object(expression: $ref) { ...V }
  }
}
fragment V on Commit {
  oid messageHeadline
  statusCheckRollup { state contexts(first: 100) { totalCount nodes {
    ... on CheckRun { name status conclusion } ... on StatusContext { context state }
  } } }
}`;

const gh = (cwd: string, args: string[]) =>
  execText('gh', ['api', ...args], { cwd, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });

// "pre-prod" and "non-prod" are not production.
export const isProduction = (label: string) => /(?<!(?:pre|non|not)[-_ ]?)prod/i.test(label);

async function find(cwd: string, repo: string, ref: string): Promise<Found> {
  const [owner, name] = repo.split('/');
  const fields = { query: QUERY, owner, name, ref: ref || 'HEAD', branch: `refs/heads/${ref || 'HEAD'}` };
  const out = await gh(cwd, ['graphql', ...Object.entries(fields).flatMap(([k, v]) => ['-f', `${k}=${v}`])]);
  const found = JSON.parse(out).data.repository as {
    defaultBranchRef: (Target & { name: string }) | null;
    branch: Target | null;
    object: Partial<Commit> | null;
  };
  const main = found.defaultBranchRef;
  if (!main?.target.oid) throw new Error('GitHub did not say what is on the main branch');
  const typed = found.branch?.target ?? found.object;
  return { main: { name: main.name, commit: main.target as Commit }, typed: typed?.oid ? (typed as Commit) : null };
}

// Two commits never compare differently later, so an answer is kept.
const compared = new Map<string, Compared>();

// Null when GitHub cannot say, as for a commit it does not have.
export async function compare(cwd: string, repo: string, from: string, to: string): Promise<Compared | null> {
  const key = `${repo} ${from} ${to}`;
  const kept = compared.get(key);
  if (kept) return kept;
  const pick =
    '{count: .total_commits, lost: .behind_by, changes: [.commits[] | {title: (.commit.message | split("\\n")[0]), by: (.author.login // .commit.author.name // ""), at: .commit.committer.date}]}';
  try {
    const got = JSON.parse(await gh(cwd, [`repos/${repo}/compare/${from}...${to}`, '--jq', pick])) as Compared;
    const found = { ...got, changes: got.changes.reverse().slice(0, MOST_CHANGES) };
    if (compared.size >= MOST_KEPT) compared.clear();
    compared.set(key, found);
    return found;
  } catch {
    return null;
  }
}

const count = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'}`;

export function checksText(rollup: Commit['statusCheckRollup']) {
  if (!rollup?.contexts.totalCount) return 'It has no checks.';
  const { totalCount: all, nodes } = rollup.contexts;
  const [failed, running] = (['failure', 'pending'] as const).map((s) => nodes.filter((c) => checkState(c) === s));
  if (rollup.state === 'SUCCESS') return all === 1 ? 'Its check passed.' : `All ${all} checks passed.`;
  if (failed.length)
    return `${failed.length} of ${all} checks failed: ${failed.map((c) => c.name || c.context).join(', ')}.`;
  return running.length ? `${running.length} of ${all} checks still run.` : 'Not all of its checks passed.';
}

const onlyMain = (env: Place) => env.production || env.defaultBranchOnly;
const refused = (env: Place, main: string) => new Error(`Nothing was sent. Only ${main} goes to ${env.label}.`);

type Runs = { sha: string; title: string } | null;

const replaces = (now: Runs, sha: string) => {
  if (!now) return 'Nothing runs there yet.';
  return now.sha === sha ? 'The same version runs there now.' : `It replaces "${now.title}".`;
};

const gone = (lost = 0) => (lost ? `${count(lost)} that ${lost === 1 ? 'is' : 'are'} there now will be gone.` : '');

// The commit `ref` names (main when empty), or why it may not go there.
async function chosen(cwd: string, repo: string, env: Place, ref: string) {
  const { main, typed } = await find(cwd, repo, ref);
  const isMain = !ref || ref === main.name;
  const commit = isMain ? main.commit : typed;
  if (!commit) throw new Error(`GitHub has no branch or commit called ${ref}. Push it first.`);
  if (onlyMain(env) && commit.oid !== main.commit.oid) throw refused(env, main.name);
  return { commit, name: isMain ? main.name : ref };
}

// What the question says before `ref` (main when empty) goes to an environment where `now` runs.
export async function readVersion(cwd: string, repo: string, env: Place, now: Runs, ref: string) {
  const { commit, name } = await chosen(cwd, repo, env, ref);
  const news = now && now.sha !== commit.oid ? await compare(cwd, repo, now.sha, commit.oid) : null;
  const what = SHA.test(name) ? 'this commit' : name;
  const changes = news?.count ? count(news.count) : '';
  const lines = [
    `This puts ${changes && `${changes} of `}${what} on ${env.label}.`,
    `The newest is "${commit.messageHeadline}".`,
    replaces(now, commit.oid),
    gone(news?.lost),
    checksText(commit.statusCheckRollup),
    env.production && 'Customers get it.',
  ];
  const version: DeployVersion = {
    ref: name,
    sha: commit.oid,
    question: `Deploy ${changes || what} to ${env.label}?`,
    detail: lines.filter(Boolean).join(' '),
  };
  return version;
}

// The commit that may go out, or a refusal that says why. `seen` is the commit the question showed. An older app sends
// the commit it showed as `ref`, or a typed name without having shown anything.
export async function allowed(cwd: string, repo: string, env: Place, ref: string, seen: string) {
  if (seen && !SHA.test(seen)) throw new Error('Nothing was sent. That is not a commit.');
  const found = await find(cwd, repo, ref);
  const shown = seen || (SHA.test(ref) ? ref : '');
  if (onlyMain(env)) return allowedMain(cwd, repo, env, found.main, ref, shown);
  const now = ref === found.main.name ? found.main.commit : found.typed;
  if (!now) throw new Error(`Nothing was sent. GitHub has no branch or commit called ${ref}.`);
  if (shown && shown !== now.oid) throw moved(ref, await compare(cwd, repo, shown, now.oid));
  return { sha: now.oid, name: ref };
}

async function allowedMain(cwd: string, repo: string, env: Place, main: Found['main'], ref: string, shown: string) {
  if (!shown) throw new Error(`Nothing was sent. Update Mekk to see what goes to ${env.label} first.`);
  if (shown === main.commit.oid) return { sha: shown, name: main.name };
  const more = await compare(cwd, repo, shown, main.commit.oid);
  // A commit that main has was main when an older app showed it.
  const wasMain = ref === main.name || (more && !more.lost);
  throw wasMain ? moved(main.name, more) : refused(env, main.name);
}

const moved = (name: string, more: Compared | null) =>
  new Error(
    more?.count && !more.lost
      ? `Nothing was sent. ${name} got ${more.count} more ${more.count === 1 ? 'change' : 'changes'} since you looked.`
      : `Nothing was sent. ${name} changed since you looked.`,
  );
