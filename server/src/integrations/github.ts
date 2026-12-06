import { NotFound, parseObject } from '../../../shared/node/http.js';
import type { AutoMerge } from './automerge.js';
import type { ArchiveOnClose } from './archiveOnClose.js';
import type { CheckState, PullRequest, PullRequestDetail } from '../../../shared/protocol.js';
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

// The last list is served at once, however old; a refresh runs behind it when it is over 30 s old.
export function listPrs(cwd: string, fresh = false): Promise<PullRequest[]> {
  const hit = lists.get(repoKey(cwd));
  if (fresh || !hit) return refresh(cwd);
  if (Date.now() - hit.at > 30_000)
    refresh(cwd).catch(() => {
      // The cached list is served; a failed refresh is tried again on the next call.
    });
  return Promise.resolve(hit.prs);
}

let auto: AutoMerge | undefined;
export const useAutoMerge = (a: AutoMerge) => {
  auto = a;
};
let archiver: ArchiveOnClose | undefined;
export const useArchiveOnClose = (a: ArchiveOnClose) => {
  archiver = a;
};
export const forgetPrs = changedHere;

const polled = new Map<string, number>();

// The check state of a PR from the last list of its repo, for rows that cannot wait on gh; the list is refetched at most every 5 min per repo, and changed runs after each fetch.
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

// Drops the oldest details past KEEP entries or KEEP_CHARS of diff; the newest one always stays.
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

function detail(cwd: string, pr: { number: number; updatedAt: string }) {
  const k = key(cwd, pr.number);
  const hit = details.get(k);
  if (hit && hit.updatedAt === pr.updatedAt) return hit.detail;
  const d = prDetail(cwd, String(pr.number));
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

async function prDetail(cwd: string, n: string): Promise<PullRequestDetail> {
  const [view, diff] = await Promise.all([
    gh(cwd, 'pr', 'view', n, '--json', 'body,reviews,comments,files,commits,statusCheckRollup'),
    gh(cwd, 'pr', 'diff', n),
  ]);
  const d = JSON.parse(view);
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
  approve: '--approve',
  comment: '--comment',
  request_changes: '--request-changes',
};
const MERGE = { squash: '--squash', merge: '--merge', rebase: '--rebase' };
export type Method = keyof typeof MERGE;
const isMethod = (m: unknown): m is Method => typeof m === 'string' && Object.hasOwn(MERGE, m);

async function act(cwd: string, n: string, verb: string, ...flags: string[]) {
  await gh(cwd, 'pr', verb, n, ...flags);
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

export function fixPrompt(
  pr: { number: number; title: string; branch: string },
  check: string,
  log: string,
  local: boolean,
) {
  return [
    `The check "${check}" failed on pull request #${pr.number} (${pr.title}, branch ${pr.branch}).`,
    local
      ? ''
      : `There is no local checkout of ${pr.branch}, so this is the repo root: check the branch out first, for example with gh pr checkout ${pr.number}.`,
    log
      ? `The last ${FIX_LOG_LINES} lines of its failed log:\n\n\`\`\`\n${logTail(log)}\n\`\`\``
      : 'No log was available for this check.',
    'Fix the failure and run the checks. Do not push.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

// The folder of the local checkout of a branch (the repo or one of its worktrees), or undefined when none has it.
async function checkoutOf(cwd: string, branch: string) {
  const blocks = (await git(cwd, ['worktree', 'list', '--porcelain'])).split('\n\n');
  const hit = blocks.find((b) => b.split('\n').includes(`branch refs/heads/${branch}`));
  return hit?.match(/^worktree (.+)$/m)?.[1];
}

// Where a chat fixing a failed check starts and its first prompt.
async function fixChat(cwd: string, n: string, body: Record<string, unknown>) {
  const pr = (await listPrs(cwd)).find((p) => p.number === Number(n));
  if (!pr) throw new NotFound(`Pull request #${n} is not open`);
  const check = String(body.name ?? '');
  const [, run, job] = /\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/.exec(String(body.url ?? '')) ?? [];
  const log = run
    ? await gh(cwd, 'run', 'view', ...(job ? ['--job', job] : [run]), '--log-failed').catch(() => '')
    : '';
  const local = await checkoutOf(cwd, pr.branch).catch(() => undefined);
  return { cwd: local ?? repoKey(cwd), text: fixPrompt(pr, check, log, Boolean(local)) };
}

export async function github(cwd: string, method: string, url: URL, readBody: () => Promise<string>) {
  const pathname = url.pathname;
  const [, , , what, n, action] = pathname.split('/');
  if (what === 'prs' && method === 'GET') return prList(cwd, url.searchParams.has('fresh'));
  if (what !== 'pr' || !/^\d+$/.test(n ?? '')) throw new NotFound(`Unknown GitHub route ${pathname}`);
  if (method === 'GET' && !action) {
    const pr = lists.get(repoKey(cwd))?.prs.find((p) => p.number === Number(n));
    return pr ? detail(cwd, pr) : prDetail(cwd, n);
  }
  if (method !== 'POST') throw new NotFound(`Unknown GitHub route ${pathname}`);
  return prAction(cwd, n, action, parseObject(await readBody()), pathname);
}

// The PR list with each PR's auto-merge and archive state.
async function prList(cwd: string, fresh: boolean) {
  const prs = await listPrs(cwd, fresh);
  // Only the PR view reads details, so only its list loads them ahead.
  for (const p of prs.filter((p) => p.reviewRequested).slice(0, PREFETCH))
    detail(cwd, p).catch(() => {
      // A failed prefetch is loaded again when the PR is opened.
    });
  const [armed, archive] = await Promise.all([auto?.state(cwd), archiver?.armed(cwd)]);
  if (!armed?.size && !archive?.size) return prs;
  return prs.map((p) => ({
    ...p,
    ...(armed?.has(p.number) && { autoMerge: armed.get(p.number) }),
    ...(archive?.has(p.number) && { archiveChat: true }),
  }));
}

// A POST on one PR: review, merge, auto-merge, archive, fix or checkout.
async function prAction(
  cwd: string,
  n: string,
  action: string | undefined,
  body: Record<string, unknown>,
  pathname: string,
) {
  if (action === 'review') return review(cwd, n, body);
  if (action === 'merge') return act(cwd, n, 'merge', isMethod(body.method) ? MERGE[body.method] : '--squash');
  if (action === 'automerge') return turnAutoMerge(cwd, n, body);
  if (action === 'archive') {
    if (!archiver) throw new Error('Archive on merge is not running');
    await archiver.turn(cwd, Number(n), body.on === true);
    return { ok: true };
  }
  if (action === 'fix') return fixChat(cwd, n, body);
  if (action === 'checkout') return act(cwd, n, 'checkout');
  throw new NotFound(`Unknown GitHub route ${pathname}`);
}

function review(cwd: string, n: string, body: Record<string, unknown>) {
  const flag = REVIEW[String(body.event)];
  const text = String(body.body ?? '').trim();
  if (!flag) throw new Error('Review event must be approve, comment or request_changes');
  if (!text && body.event !== 'approve') throw new Error('Write a comment first');
  return act(cwd, n, 'review', flag, ...(text ? ['--body', text] : []));
}

function turnAutoMerge(cwd: string, n: string, body: Record<string, unknown>) {
  if (!auto) throw new Error('Auto-merge is not running');
  if (!isMethod(body.method)) throw new Error('Method must be squash, merge or rebase');
  return auto.turn(cwd, Number(n), body.on === true, body.method);
}

// The number of the merged PR of a branch, or undefined when it has none.
export async function mergedPrNumber(cwd: string, branch: string) {
  return (
    JSON.parse(
      await gh(cwd, 'pr', 'list', '--head', branch, '--state', 'merged', '--json', 'number', '--limit', '1'),
    ) as Array<{ number: number }>
  )[0]?.number;
}

// The URL of the PR of a branch, or undefined when it has none.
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
