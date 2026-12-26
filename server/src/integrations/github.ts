import { NotFound, parseObject } from '../../../shared/node/http.js';
import type { BranchPr, CheckState, PullRequest, PullRequestDetail } from '../../../shared/protocol.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { execText } from '../execText.js';
import { MAX_BRANCH_DIFF, git } from '../workspace/git.js';

const LIST =
  'number,title,author,headRefName,isDraft,reviewDecision,statusCheckRollup,updatedAt,url,headRefOid,additions,deletions';
const lists = new Map<string, { at: number; prs: PullRequest[] }>();
const refreshing = new Map<string, Promise<PullRequest[]>>();
const details = new Map<string, { updatedAt: string; detail: Promise<PullRequestDetail>; size?: number }>();
const PREFETCH = 5;
const KEEP = 20;
// Diff text the cached details may hold together, so a few huge PRs do not stay in memory.
const KEEP_CHARS = 8_000_000;
const keys = new Map<string, string>();

// Worktrees of one repo share a key, so their chats share one PR list and detail cache.
export function repoKey(cwd: string) {
  let k = keys.get(cwd);
  if (k !== undefined) return k;
  k = cwd;
  try {
    const gitdir = readFileSync(path.join(cwd, '.git'), 'utf8')
      .match(/^gitdir: (.+)$/m)?.[1]
      .trim();
    if (gitdir) {
      const dir = path.resolve(cwd, gitdir);
      k = path.dirname(path.resolve(dir, readFileSync(path.join(dir, 'commondir'), 'utf8').trim()));
    }
  } catch {
    // .git is a folder or missing, so this is no linked worktree: the folder is its own key.
  }
  keys.set(cwd, k);
  return k;
}

// biome-ignore lint/style/noProcessEnv: gh inherits the server's environment
const ENV = { ...process.env, GH_NO_UPDATE_NOTIFIER: '1', GH_PROMPT_DISABLED: '1' };

export async function gh(cwd: string, ...args: string[]) {
  try {
    return await execText('gh', args, { cwd, maxBuffer: 64 * 1024 * 1024, env: ENV, timeout: 60_000 });
  } catch (err) {
    const text = (err as Error).message;
    if (text === 'gh is not installed')
      throw new Error('The GitHub CLI is not installed. Install it with: brew install gh');
    if (/gh auth login|not logged in/i.test(text))
      throw new Error('The GitHub CLI is not logged in. Run: gh auth login');
    if (/no git remotes|not a git repository|none of the git remotes/i.test(text))
      throw new Error('This folder has no GitHub remote');
    throw new Error(text);
  }
}

export type Check = {
  conclusion?: string;
  state?: string;
  status?: string;
  name?: string;
  context?: string;
  detailsUrl?: string;
  targetUrl?: string;
};

export const checkState = (c: Check): CheckState => {
  const v = (c.conclusion || c.state || c.status || '').toUpperCase();
  if (['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(v)) return 'success';
  if (['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(v))
    return 'failure';
  return 'pending';
};

function rollup(checks: Check[] = []): CheckState {
  const states = checks.map(checkState);
  if (!states.length) return 'none';
  return states.includes('failure') ? 'failure' : states.includes('pending') ? 'pending' : 'success';
}

const list = async (cwd: string, ...extra: string[]) =>
  JSON.parse(await gh(cwd, 'pr', 'list', '--json', LIST, '--limit', '30', ...extra));

// Bumped when a PR changes here, so a list fetched before it is not stored.
const generation = new Map<string, number>();
// The agent host keeps its own lists for PR check chips; the server tells it of each change through this.
let tellHost: (cwd: string) => void = () => {
  // No host listens until onPrsChanged sets one.
};
export const onPrsChanged = (fn: (cwd: string) => void) => {
  tellHost = fn;
};

const changedHere = (cwd: string) => {
  generation.set(repoKey(cwd), (generation.get(repoKey(cwd)) ?? 0) + 1);
  lists.delete(repoKey(cwd));
  refreshing.delete(repoKey(cwd));
  polled.delete(repoKey(cwd));
  tellHost(cwd);
};

async function fetchList(cwd: string): Promise<PullRequest[]> {
  const gen = generation.get(repoKey(cwd));
  const [all, mine, requested] = await Promise.all([
    list(cwd),
    list(cwd, '--author', '@me'),
    list(cwd, '--search', 'user-review-requested:@me'),
  ]);
  const byNumber = new Map<number, PullRequest>();
  for (const p of [...all, ...mine, ...requested]) {
    byNumber.set(p.number, {
      number: p.number,
      title: p.title,
      author: p.author?.login ?? '',
      branch: p.headRefName,
      draft: p.isDraft,
      review: p.reviewDecision ?? '',
      checks: rollup(p.statusCheckRollup),
      updatedAt: p.updatedAt,
      url: p.url,
      sha: p.headRefOid ?? '',
      additions: p.additions,
      deletions: p.deletions,
      mine: mine.some((m: { number: number }) => m.number === p.number),
      reviewRequested: requested.some((m: { number: number }) => m.number === p.number),
      repo: repoKey(cwd),
    });
  }
  const prs = [...byNumber.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (gen !== generation.get(repoKey(cwd))) return prs;
  lists.set(repoKey(cwd), { at: Date.now(), prs });
  for (const p of prs)
    if (details.get(key(cwd, p.number))?.updatedAt !== p.updatedAt) details.delete(key(cwd, p.number));
  return prs;
}

function refresh(cwd: string) {
  let p = refreshing.get(repoKey(cwd));
  if (!p) {
    const mine: Promise<PullRequest[]> = fetchList(cwd).finally(
      () => refreshing.get(repoKey(cwd)) === mine && refreshing.delete(repoKey(cwd)),
    );
    p = mine;
    refreshing.set(repoKey(cwd), mine);
  }
  return p;
}

export function listPrs(cwd: string, fresh = false): Promise<PullRequest[]> {
  const hit = lists.get(repoKey(cwd));
  if (fresh || !hit) return refresh(cwd);
  if (Date.now() - hit.at > 30_000)
    refresh(cwd).catch(() => {
      // The cached list is served; a failed refresh is tried again on the next call.
    });
  return Promise.resolve(hit.prs);
}

export async function branchPrs(cwd: string): Promise<BranchPr[]> {
  const prs = await listPrs(cwd).catch(() => []);
  return prs.map((p) => ({ branch: p.branch, number: p.number, url: p.url, state: p.draft ? 'draft' : 'open' }));
}

export const forgetPrs = changedHere;

const polled = new Map<string, number>();

export function prChecks(cwd: string, number: number, changed: () => void): CheckState | undefined {
  if (Date.now() - (polled.get(repoKey(cwd)) ?? 0) > 5 * 60_000) {
    polled.set(repoKey(cwd), Date.now());
    refresh(cwd).then(changed, () => {
      // The last list keeps serving; the next poll after 5 min tries again.
    });
  }
  return lists.get(repoKey(cwd))?.prs.find((p) => p.number === number)?.checks;
}

const key = (cwd: string, n: number | string) => `${repoKey(cwd)}#${n}`;

function trimDetails() {
  let chars = [...details.values()].reduce((n, e) => n + (e.size ?? 0), 0);
  while (details.size > 1 && (details.size > KEEP || chars > KEEP_CHARS)) {
    const next = details.entries().next();
    if (next.done) break;
    const [oldest, entry] = next.value;
    chars -= entry.size ?? 0;
    details.delete(oldest);
  }
}

function detail(cwd: string, pr: { number: number; updatedAt: string; sha: string }) {
  const k = key(cwd, pr.number);
  const hit = details.get(k);
  if (hit && hit.updatedAt === pr.updatedAt) return hit.detail;
  const d = prDetail(cwd, String(pr.number), pr.sha);
  const entry: { updatedAt: string; detail: Promise<PullRequestDetail>; size?: number } = {
    updatedAt: pr.updatedAt,
    detail: d,
  };
  details.set(k, entry);
  d.then(
    (r) => {
      entry.size = r.diff.length;
      trimDetails();
    },
    () => details.get(k) === entry && details.delete(k),
  );
  trimDetails();
  return d;
}

export type Issue = { number: number; title: string; url: string; updatedAt: string };

export async function listIssues(cwd: string): Promise<Issue[]> {
  return JSON.parse(
    await gh(cwd, 'issue', 'list', '--assignee', '@me', '--json', 'number,title,url,updatedAt', '--limit', '30'),
  );
}

type Author = { login?: string; name?: string };

// known: the newest commit as the list had it.
async function prDetail(cwd: string, n: string, known?: string): Promise<PullRequestDetail> {
  const [view, early] = await Promise.all([
    gh(cwd, 'pr', 'view', n, '--json', 'headRefOid,body,reviews,comments,files,commits,statusCheckRollup'),
    gh(cwd, 'pr', 'diff', n),
  ]);
  const d = JSON.parse(view);
  // A commit may have come between the two answers, and the page must not name one that its diff does not have.
  const diff = d.headRefOid === known ? early : await gh(cwd, 'pr', 'diff', n);
  const reviews = [
    ...d.reviews
      .filter((r: { state: string; body: string }) => r.body || r.state !== 'COMMENTED')
      .map((r: { author: Author; state: string; body: string; submittedAt: string }) => ({
        author: r.author?.login ?? '',
        state: r.state,
        body: r.body,
        at: r.submittedAt,
      })),
    ...d.comments.map((c: { author: Author; body: string; createdAt: string }) => ({
      author: c.author?.login ?? '',
      state: 'COMMENTED',
      body: c.body,
      at: c.createdAt,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return {
    sha: d.headRefOid ?? '',
    body: d.body,
    checks: (d.statusCheckRollup as Check[]).map((c) => ({
      name: c.name || c.context || '',
      state: checkState(c),
      url: c.detailsUrl || c.targetUrl || '',
    })),
    reviews,
    files: d.files.map((f: { path: string; additions: number; deletions: number }) => ({
      path: f.path,
      additions: f.additions,
      deletions: f.deletions,
    })),
    commits: d.commits.map((c: { oid: string; messageHeadline: string; authors: Author[] }) => ({
      oid: c.oid,
      message: c.messageHeadline,
      author: c.authors[0]?.login || c.authors[0]?.name || '',
    })),
    diff: diff.length > MAX_BRANCH_DIFF ? diff.slice(0, MAX_BRANCH_DIFF) : diff,
  };
}

const REVIEW: Record<string, string> = {
  comment: '--comment',
  request_changes: '--request-changes',
};
const MERGE = { squash: '--squash', merge: '--merge', rebase: '--rebase' };
type Method = keyof typeof MERGE;
const isMethod = (m: unknown): m is Method => typeof m === 'string' && Object.hasOwn(MERGE, m);

async function act(cwd: string, n: string, verb: string, ...flags: string[]) {
  await gh(cwd, 'pr', verb, n, ...flags);
  changedHere(cwd);
  details.delete(key(cwd, n));
  return { ok: true };
}

// Approves or merges the commit that was read, and nothing when the pull request has a newer one.
async function onRead(
  cwd: string,
  n: string,
  body: Record<string, unknown>,
  done: string,
  args: (sha: string) => string[],
) {
  const sha = String(body.sha ?? '');
  if (!/^[0-9a-f]{40}$/i.test(sha))
    throw new Error(`Nothing was ${done}: the app did not say which commit you read. Update the app.`);
  const moved = async () => JSON.parse(await gh(cwd, 'pr', 'view', n, '--json', 'headRefOid')).headRefOid !== sha;
  const refuse = () => {
    changedHere(cwd);
    details.delete(key(cwd, n));
    throw new Error(`Nothing was ${done}: there are commits you have not read`);
  };
  if (await moved()) refuse();
  try {
    await gh(cwd, ...args(sha));
  } catch (err) {
    if (await moved().catch(() => false)) refuse();
    throw err;
  }
  changedHere(cwd);
  details.delete(key(cwd, n));
  return { ok: true };
}

const FIX_LOG_LINES = 80;

export const logTail = (log: string) =>
  log
    .split('\n')
    .filter((l) => l.trim())
    .slice(-FIX_LOG_LINES)
    .join('\n');

export function fixPrompt(pr: { number: number; title: string; branch: string }, check: string, log: string) {
  return [
    `The check "${check}" failed on pull request #${pr.number} (${pr.title}, branch ${pr.branch}).`,
    log
      ? `The last ${FIX_LOG_LINES} lines of its failed log:\n\n\`\`\`\n${logTail(log)}\n\`\`\``
      : 'No log was available for this check.',
    'Fix the failure and run the checks. Do not push.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function checkoutOf(cwd: string, branch: string) {
  const blocks = (await git(cwd, ['worktree', 'list', '--porcelain'])).split('\n\n');
  const hit = blocks.find((b) => b.split('\n').includes(`branch refs/heads/${branch}`));
  return hit?.match(/^worktree (.+)$/m)?.[1];
}

// Makes a folder of its own for a pull request (pullFolder.ts).
type Folder = (cwd: string, number: number) => Promise<string>;

async function fixChat(cwd: string, n: string, body: Record<string, unknown>, folder: Folder) {
  const pr = (await listPrs(cwd)).find((p) => p.number === Number(n));
  if (!pr) throw new NotFound(`Pull request #${n} is not open`);
  const check = String(body.name ?? '');
  const [, run, job] = /\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/.exec(String(body.url ?? '')) ?? [];
  const log = run
    ? await gh(cwd, 'run', 'view', ...(job ? ['--job', job] : [run]), '--log-failed').catch(() => '')
    : '';
  const local = await checkoutOf(cwd, pr.branch).catch(() => undefined);
  return { cwd: local ?? (await folder(cwd, pr.number)), text: fixPrompt(pr, check, log) };
}

async function openChat(cwd: string, n: string, folder: Folder) {
  const pr = (await listPrs(cwd)).find((p) => p.number === Number(n));
  if (!pr) throw new NotFound(`Pull request #${n} is not open`);
  return { cwd: await folder(cwd, pr.number), text: openPrompt(pr) };
}

export const openPrompt = (pr: { number: number; title: string; branch: string }) =>
  [
    `This folder has pull request #${pr.number} (${pr.title}), on a branch of its own. The pull request's branch is ${pr.branch}.`,
    'Say in one or two sentences that it is ready here, and offer to start the project so that I can try it. Do not start or change anything before I answer.',
  ].join('\n\n');

export async function github(cwd: string, method: string, url: URL, readBody: () => Promise<string>, folder: Folder) {
  const pathname = url.pathname;
  const [, , , what, n, action] = pathname.split('/');
  if (what === 'prs' && method === 'GET') return prList(cwd, url.searchParams.has('fresh'));
  if (what !== 'pr' || !/^\d+$/.test(n ?? '')) throw new NotFound(`Unknown GitHub route ${pathname}`);
  if (method === 'GET' && !action) {
    const pr = lists.get(repoKey(cwd))?.prs.find((p) => p.number === Number(n));
    return pr ? detail(cwd, pr) : prDetail(cwd, n);
  }
  if (method !== 'POST') throw new NotFound(`Unknown GitHub route ${pathname}`);
  return prAction(cwd, n, action, parseObject(await readBody()), folder);
}

async function prList(cwd: string, fresh: boolean) {
  const prs = await listPrs(cwd, fresh);
  // Only the PR view reads details, so only its list loads them ahead.
  for (const p of prs.filter((p) => p.reviewRequested).slice(0, PREFETCH))
    detail(cwd, p).catch(() => {
      // A failed prefetch is loaded again when the PR is opened.
    });
  return prs;
}

async function prAction(
  cwd: string,
  n: string,
  action: string | undefined,
  body: Record<string, unknown>,
  folder: Folder,
) {
  if (action === 'review') return review(cwd, n, body);
  if (action === 'merge') {
    const how = isMethod(body.method) ? MERGE[body.method] : '--squash';
    return onRead(cwd, n, body, 'merged', (sha) => ['pr', 'merge', n, how, '--match-head-commit', sha]);
  }
  if (action === 'fix') return fixChat(cwd, n, body, folder);
  if (action === 'open') return openChat(cwd, n, folder);
  throw new NotFound(`Unknown GitHub route ${action}`);
}

function review(cwd: string, n: string, body: Record<string, unknown>) {
  const text = String(body.body ?? '').trim();
  // gh pr review approves whatever is newest; the API names the commit.
  if (body.event === 'approve')
    return onRead(cwd, n, body, 'approved', (sha) => [
      ...['api', '--method', 'POST', `repos/{owner}/{repo}/pulls/${n}/reviews`],
      ...['-f', 'event=APPROVE', '-f', `commit_id=${sha}`, ...(text ? ['-f', `body=${text}`] : [])],
    ]);
  const flag = REVIEW[String(body.event)];
  if (!flag) throw new Error('Review event must be approve, comment or request_changes');
  if (!text) throw new Error('Write a comment first');
  return act(cwd, n, 'review', flag, '--body', text);
}

export type MergedPr = { number: number; head: string; commits: string[] };

// The last merged pull requests from a branch of this name, with the commits each one had.
export async function mergedPrs(cwd: string, branch: string): Promise<MergedPr[]> {
  const fields = 'number,headRefOid,commits';
  const out = await gh(cwd, 'pr', 'list', '--head', branch, '--state', 'merged', '--json', fields, '--limit', '5');
  return (JSON.parse(out) as Array<{ number: number; headRefOid: string; commits: { oid: string }[] }>).map((p) => ({
    number: p.number,
    head: p.headRefOid,
    commits: p.commits.map((c) => c.oid),
  }));
}

// The commits at which pull requests of the branch were merged.
export async function mergedPrTips(cwd: string, branch: string) {
  const out = await gh(
    cwd,
    'pr',
    'list',
    '--head',
    branch,
    '--state',
    'merged',
    '--json',
    'headRefOid',
    '--limit',
    '5',
  );
  return (JSON.parse(out) as { headRefOid: string }[]).map((p) => p.headRefOid);
}

export async function prForBranch(cwd: string, branch: string): Promise<string | undefined> {
  try {
    return JSON.parse(await gh(cwd, 'pr', 'view', branch, '--json', 'url')).url;
  } catch (err) {
    if (/no pull requests? found/i.test((err as Error).message)) return undefined;
    throw err;
  }
}

export async function openPr(cwd: string, branch: string, base: string, title: string, body: string) {
  const out = await gh(cwd, 'pr', 'create', '--head', branch, '--base', base, '--title', title, '--body', body);
  lists.delete(repoKey(cwd));
  return out.trim().split('\n').pop() ?? '';
}
