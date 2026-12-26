import { copyFile, lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { safeResolve } from './paths.js';
import type { GitCommit, GitFile, GitStatus } from '../../../shared/protocol.js';
import { exec } from '../../../shared/node/exec.js';
import { NotFound } from '../../../shared/node/http.js';
import { guardedGit } from './history/guard.js';
import { refuseMarks } from './history/marks.js';
import { bringBack, keepingCopy } from './undone.js';

export { git } from './history/gitExec.js';
import { git, LITERAL } from './history/gitExec.js';

// For a folder an agent wrote in: no hooks and no fsmonitor command from its config.
export const SAFE_GIT = [
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'diff.ignoreSubmodules=all',
];
export const safeGit = (cwd: string, args: string[], ok?: number[], env?: Record<string, string>) =>
  git(cwd, [...SAFE_GIT, ...args], ok, env);

const KIND: Record<string, GitFile['status']> = { M: 'M', T: 'M', A: 'A', C: 'A', D: 'D', R: 'R' };

const fileOf = (path: string, s: string, staged: boolean): GitFile =>
  s === 'u'
    ? { path, status: 'M', staged, conflict: true }
    : { path, status: s === '?' ? '?' : (KIND[s] ?? 'M'), staged };

type AddFile = (p: string, s: string, staged: boolean) => number | false;

function addChanged(f: string[], add: AddFile, hashes: Record<string, string>, prefix: string) {
  const p = f.slice(f[0] === '1' ? 8 : 9).join(' ');
  if (f[1][0] !== '.' && add(p, f[1][0], true)) hashes[`s:${p.slice(prefix.length)}`] = f[7];
  if (f[1][1] !== '.') add(p, f[1][1], false);
}

function readHeader(f: string[], status: Pick<GitStatus, 'head' | 'branch' | 'ahead' | 'behind'>) {
  if (f[1] === 'branch.oid') status.head = f[2];
  else if (f[1] === 'branch.head') status.branch = f[2];
  else if (f[1] === 'branch.ab') [status.ahead, status.behind] = [Number(f[2]), -Number(f[3])];
}

export function parseStatus(out: string, prefix = ''): GitStatus & { hashes: Record<string, string> } {
  const hashes: Record<string, string> = {};
  const status = { branch: '', head: '', ahead: 0, behind: 0, files: [] as GitFile[], hashes };
  const outside = { staged: [] as string[], conflicts: [] as string[] };
  const add: AddFile = (p, s, staged) => {
    if (p.startsWith(prefix)) return status.files.push(fileOf(p.slice(prefix.length), s, staged));
    if (s === 'u') outside.conflicts.push(path.posix.relative(prefix, p));
    else if (staged) outside.staged.push(path.posix.relative(prefix, p));
    return false;
  };
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    const f = line.split(' ');
    if (f[0] === '#') readHeader(f, status);
    else if (f[0] === '1' || f[0] === '2') {
      // A rename's original path is the next part.
      if (f[0] === '2') i++;
      addChanged(f, add, hashes, prefix);
    } else if (f[0] === 'u') add(f.slice(10).join(' '), 'u', false);
    else if (f[0] === '?') add(line.slice(2), '?', false);
  }
  return outside.staged.length || outside.conflicts.length ? { ...status, outside } : status;
}

// Staged rows carry their index blob from git status; worktree rows get the blob of the file on disk, so Mark as viewed clears after an edit.
async function readStatus(cwd: string) {
  const [out, paths] = await Promise.all([
    git(cwd, ['status', '--porcelain=v2', '-b', '-z', '-uall']),
    git(cwd, ['rev-parse', '--show-prefix', '--git-path', 'SQUASH_MSG']),
  ]);
  const [prefix, squashFile] = paths.split('\n');
  const status = parseStatus(out, prefix.trim());
  // A squash merge leaves its changes staged and git's prepared message for the commit box.
  const squash = await readFile(path.resolve(cwd, squashFile.trim()), 'utf8').catch(() => '');
  if (squash) status.prepared = squash.replace(/^#.*\n?/gm, '').trim();
  const disk = status.files.filter((f) => !f.staged && f.status !== 'D').map((f) => f.path);
  if (disk.length && disk.length <= 1000) {
    const blobs = (await git(cwd, ['hash-object', '--', ...disk]).catch(() => '')).split('\n');
    if (blobs.length >= disk.length) for (const [i, p] of disk.entries()) status.hashes[`w:${p}`] = blobs[i];
  }
  return status;
}

const running = new Map<string, Promise<GitStatus>>();
const queued = new Map<string, Promise<GitStatus>>();

// One git status per folder at a time. Calls that arrive while one runs share a single next run, which starts
// after it, so every caller still sees the tree as it was after its call.
export function gitStatus(cwd: string): Promise<GitStatus> {
  const start = () => {
    const p: Promise<GitStatus> = readStatus(cwd).finally(() => running.get(cwd) === p && running.delete(cwd));
    running.set(cwd, p);
    return p;
  };
  const now = running.get(cwd);
  if (!now) return start();
  let next = queued.get(cwd);
  if (!next) {
    next = now
      .catch(() => undefined)
      .then(() => {
        queued.delete(cwd);
        return start();
      });
    queued.set(cwd, next);
  }
  return next;
}

function relPaths(cwd: string, paths: unknown) {
  if (!Array.isArray(paths) || !paths.length) throw new Error('No paths given');
  return paths.map((p) => path.relative(cwd, safeResolve(cwd, String(p))) || '.');
}

const untracked = async (cwd: string, paths: string[]) =>
  new Set(
    (await git(cwd, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...paths], [0], LITERAL))
      .split('\0')
      .filter(Boolean),
  );

async function diff(cwd: string, file: string, staged: boolean) {
  const [p] = relPaths(cwd, [file]);
  if (!staged && (await untracked(cwd, [p])).has(p)) return git(cwd, ['diff', '--no-index', '--', '/dev/null', p], [1]);
  return git(cwd, ['diff', ...(staged ? ['--cached'] : []), '--', p], [0], LITERAL);
}

const guardedFiles = (cwd: string, args: string[]) => guardedGit(cwd, args, undefined, LITERAL);

const NAMES = ['--name-only', '-z', '--relative', '--no-renames'];
const names = async (cwd: string, args: string[], ok = [0]) =>
  (await git(cwd, args, ok, LITERAL)).split('\0').filter(Boolean);

// The files go back to their staged text, and new ones are removed.
async function discard(cwd: string, paths: string[]) {
  const loose = await untracked(cwd, paths);
  const tracked = paths.filter((p) => !loose.has(p));
  const changed = tracked.length ? await names(cwd, ['diff', ...NAMES, '--', ...tracked]) : [];
  return keepingCopy(cwd, [...loose, ...changed], async () => {
    if (loose.size) await guardedFiles(cwd, ['clean', '-f', '-q', '--', ...loose]);
    if (tracked.length) await guardedFiles(cwd, ['checkout', '-q', '--', ...tracked]);
  });
}

// The files go back to the last commit, and those it does not have are removed.
async function revert(cwd: string, paths: string[]) {
  const loose = await untracked(cwd, paths);
  const inHead = new Set(await names(cwd, ['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', ...paths], [0, 128]));
  const tracked = paths.filter((p) => !loose.has(p) && inHead.has(p));
  const added = paths.filter((p) => !loose.has(p) && !inHead.has(p));
  // A staged rename's new path counts as added; its old path comes back with it.
  const olds = added.length ? await renamedFrom(cwd, added) : [];
  const changed = tracked.length ? await names(cwd, ['diff', ...NAMES, 'HEAD', '--', ...tracked]) : [];
  const made = added.length ? await names(cwd, ['ls-files', '-z', '--', ...added]) : [];
  return keepingCopy(cwd, [...loose, ...changed, ...made, ...olds], async () => {
    if (loose.size) await guardedFiles(cwd, ['clean', '-f', '-q', '--', ...loose]);
    if (added.length) await guardedFiles(cwd, ['rm', '-f', '-q', '--ignore-unmatch', '--', ...added]);
    if (tracked.length || olds.length) await guardedFiles(cwd, ['checkout', '-q', 'HEAD', '--', ...tracked, ...olds]);
  });
}

// The old paths of staged renames to `paths`, from cwd; one outside it starts with `../`.
async function renamedFrom(cwd: string, paths: string[]) {
  const [out, top] = await Promise.all([
    git(cwd, ['diff', '--cached', '-M', '--name-status', '-z', '--no-relative', 'HEAD'], [0, 128]),
    git(cwd, ['rev-parse', '--show-prefix']),
  ]);
  const prefix = top.replace(/\n$/, '');
  const parts = out.split('\0');
  const olds: string[] = [];
  for (let i = 0; i < parts.length - 1; i += 2) {
    if (!/^[RC]/.test(parts[i])) continue;
    const [from, to] = [parts[i + 1], parts[i + 2]];
    if (parts[i][0] === 'R' && paths.some((p) => prefix + p === to)) olds.push(path.posix.relative(prefix, from));
    i++;
  }
  return olds;
}

// Reads `git diff --numstat -z`: a rename has an empty path and its old and new paths as the next two fields.
function parseNumstat(out: string) {
  const files: { path: string; additions: number; deletions: number }[] = [];
  const parts = out.split('\0');
  for (let i = 0; i < parts.length - 1; i++) {
    const [add, del, ...name] = parts[i].split('\t');
    let file = name.join('\t');
    if (!file) {
      i += 2;
      file = parts[i];
    }
    files.push({ path: file, additions: Number(add) || 0, deletions: Number(del) || 0 });
  }
  return files;
}

export const MAX_BRANCH_DIFF = 2_000_000;

export const defaultBase = async (cwd: string, env?: Record<string, string>, fallback = 'origin/main') =>
  (
    await safeGit(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], undefined, env).catch(() => fallback)
  ).trim();

// The main checkout of the repo the chat is in, also when the chat runs inside one of its worktrees.
// Cached for a minute: build records, cards and the board ask for it on every event and poll.
const checkouts = new Map<string, { at: number; repo: Promise<string> }>();
export function mainCheckout(cwd: string) {
  const hit = checkouts.get(cwd);
  if (hit && Date.now() - hit.at < 60_000) return hit.repo;
  const repo = exec('git', ['-C', cwd, 'worktree', 'list', '--porcelain']).then(({ stdout }) =>
    stdout.split('\n')[0].replace(/^worktree /, ''),
  );
  repo.catch(() => checkouts.delete(cwd));
  checkouts.set(cwd, { at: Date.now(), repo });
  const oldest = checkouts.keys().next().value;
  if (checkouts.size > 200 && oldest !== undefined) checkouts.delete(oldest);
  return repo;
}

const mergeBase = async (cwd: string, base: string, env?: Record<string, string>) =>
  (await safeGit(cwd, ['merge-base', base, 'HEAD'], undefined, env).catch(() => '')).trim();
const PLAIN_DIFF = ['--no-ext-diff', '--no-textconv', '--relative'];

// The files and patch from `since` to the working tree, or to the commits in `to`. A patch over MAX_BRANCH_DIFF is left out.
// Names start at cwd, and files outside it are left out, as in the status.
// With ws false, whitespace-only changes are left out (git diff -w).
export async function diffSince(...args: Parameters<typeof wholeDiff>) {
  const { files, diff } = await wholeDiff(...args);
  return { files, diff: diff.length > MAX_BRANCH_DIFF ? '' : diff };
}

async function wholeDiff(cwd: string, since: string, to: string[] = [], env?: Record<string, string>, ws = true) {
  const flags = ws ? PLAIN_DIFF : [...PLAIN_DIFF, '-w'];
  const [numstat, diff] = await Promise.all([
    safeGit(cwd, ['diff', '--numstat', '-z', ...flags, since, ...to], undefined, env),
    safeGit(cwd, ['-c', 'core.quotePath=false', 'diff', ...flags, since, ...to], undefined, env),
  ]);
  return { files: parseNumstat(numstat), diff };
}

// The files that differ, without their patch. `new` marks one that `since` does not have.
export async function filesSince(
  cwd: string,
  since: string,
  to: string[] = [],
  env?: Record<string, string>,
  ws = true,
) {
  const read = (...how: string[]) => safeGit(cwd, ['diff', ...how, '-z', ...PLAIN_DIFF, since, ...to], undefined, env);
  const [numstat, added] = await Promise.all([
    read('--numstat', ...(ws ? [] : ['-w'])),
    read('--name-only', '--diff-filter=A'),
  ]);
  const fresh = new Set(added.split('\0'));
  return parseNumstat(numstat).map((f) => (fresh.has(f.path) ? { ...f, new: true as const } : f));
}

async function pickedBase(cwd: string, base: string | null) {
  if (!base || base.startsWith('-')) return null;
  return (await safeGit(cwd, ['rev-parse', '--verify', '-q', `${base}^{commit}`]).catch(() => '')).trim() ? base : null;
}

async function branchList(cwd: string) {
  const out = await safeGit(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes']);
  return {
    branches: out.split('\n').filter((b) => b && !b.endsWith('/HEAD') && b !== 'origin'),
    base: (await defaultBase(cwd)).replace(/^origin\//, ''),
  };
}

// What this branch committed since it left the base (the default branch unless one is picked), for review before a PR.
async function branchDiff(cwd: string, picked: string | null = null, ws = true, scope: string | null = null) {
  if (scope === 'uncommitted')
    return { base: 'HEAD', scope, ...(await workingDiff(cwd, 'HEAD', undefined, ws)), commits: [] };
  const chosen = await pickedBase(cwd, picked);
  const base = chosen ?? (await defaultBase(cwd));
  const label = chosen ?? base.replace(/^origin\//, '');
  const since = await mergeBase(cwd, base);
  if (!since) return { base: label, files: [], diff: '', commits: [] };
  const [diff, log] = await Promise.all([
    diffSince(cwd, since, ['HEAD'], undefined, ws),
    safeGit(cwd, ['log', `--max-count=${MAX_BRANCH_COMMITS}`, LOG_FORMAT, `${since}..HEAD`]),
  ]);
  return { base: label, ...diff, commits: parseLog(log) };
}

const MAX_BRANCH_COMMITS = 50;
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

async function commitDiff(cwd: string, hash: string, ws = true) {
  if (!/^[0-9a-f]{4,40}$/i.test(hash)) throw new Error('hash must be a commit hash');
  const parent = (await safeGit(cwd, ['rev-parse', '--verify', '-q', `${hash}^`]).catch(() => '')).trim();
  return diffSince(cwd, parent || EMPTY_TREE, [hash], undefined, ws);
}
const MAX_LOOSE = 200;
// How many names one git command gets.
const NAMES_AT_ONCE = 1000;

export async function hasWork(cwd: string, env?: Record<string, string>) {
  if ((await safeGit(cwd, ['status', '--porcelain', '--ignore-submodules=all'], undefined, env)).trim()) return true;
  const since = await mergeBase(cwd, await defaultBase(cwd, env), env);
  return !since || Number(await safeGit(cwd, ['rev-list', '--count', `${since}..HEAD`], undefined, env)) > 0;
}

// Commits and uncommitted changes against the merge base, with untracked files read through --no-index so nothing is staged.
// Untracked files join one diff as intent-to-add entries in a copy of the index, so the worktree's own index is left as it was.
async function withLoose<T>(
  cwd: string,
  loose: string[],
  env: Record<string, string> | undefined,
  fn: (env?: Record<string, string>) => Promise<T>,
) {
  if (!loose.length) return fn(env);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'review-'));
  try {
    const e = { ...env, GIT_INDEX_FILE: path.join(dir, 'index'), GIT_LITERAL_PATHSPECS: '1' };
    const index = path.resolve(cwd, (await safeGit(cwd, ['rev-parse', '--git-path', 'index'], undefined, env)).trim());
    await copyFile(index, e.GIT_INDEX_FILE).catch(() => {
      /* no index yet: git starts from an empty one */
    });
    for (let i = 0; i < loose.length; i += NAMES_AT_ONCE)
      await safeGit(cwd, ['add', '-N', '--', ...loose.slice(i, i + NAMES_AT_ONCE)], undefined, e);
    return await fn(e);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// hidden: the files whose changes are not in the patch, so nobody can read them: new ones past MAX_LOOSE, files that are
// not text, and the largest ones once the patch is over MAX_BRANCH_DIFF.
export async function reviewDiff(cwd: string, env?: Record<string, string>) {
  const base = await defaultBase(cwd, env);
  const since = (await mergeBase(cwd, base, env)) || 'HEAD';
  const loose = await looseFiles(cwd, env);
  const whole = await withLoose(cwd, loose.slice(0, MAX_LOOSE), env, (e) => wholeDiff(cwd, since, [], e));
  const left = loose.slice(MAX_LOOSE);
  const { diff, hidden } = readable(whole.files, whole.diff);
  return {
    base: base.replace(/^origin\//, ''),
    files: [...whole.files, ...left.map((p) => ({ path: p, additions: 0, deletions: 0 }))],
    diff,
    hidden: [...hidden, ...left],
  };
}

function readable(files: { path: string }[], diff: string) {
  const parts: string[] = [];
  let name = '';
  for (const part of diff.split(/^(?=diff --git )/m).filter(Boolean)) {
    const head = part.split('\n', 1)[0];
    // A file that became a link has two patches: the old one gone and the new one made.
    if (head === name) parts.push(parts.pop() + part);
    else parts.push(part);
    name = head;
  }
  // git lists the files in the same order in both. Without a patch for each, none can be told apart.
  if (parts.length !== files.length) return { diff: '', hidden: files.map((f) => f.path) };
  const shown = new Set<number>();
  let size = 0;
  for (const i of parts.map((_, n) => n).sort((a, b) => parts[a].length - parts[b].length)) {
    if (/^Binary files /m.test(parts[i])) continue;
    size += parts[i].length;
    if (size > MAX_BRANCH_DIFF) break;
    shown.add(i);
  }
  return {
    diff: parts.filter((_, i) => shown.has(i)).join(''),
    hidden: files.filter((_, i) => !shown.has(i)).map((f) => f.path),
  };
}

async function looseFiles(cwd: string, env?: Record<string, string>) {
  const listed = (await safeGit(cwd, ['ls-files', '-z', '--others', '--exclude-standard'], undefined, env))
    .split('\0')
    .filter(Boolean);
  // A pipe or socket would block the diff, and a nested repo is not a file.
  const loose: string[] = [];
  for (const p of listed) {
    const st = await lstat(path.join(cwd, p)).catch(() => null);
    if (st && (st.isFile() || st.isSymbolicLink())) loose.push(p);
  }
  return loose;
}

async function workingDiff(cwd: string, since: string, env?: Record<string, string>, ws = true) {
  const loose = await looseFiles(cwd, env);
  return withLoose(cwd, loose.slice(0, MAX_LOOSE), env, (e) => diffSince(cwd, since, [], e, ws));
}

// The files on disk that differ from `since`, with every one that was never committed.
export const workingFiles = async (cwd: string, since: string, ws: boolean) =>
  withLoose(cwd, await looseFiles(cwd), undefined, (e) => filesSince(cwd, since, [], e, ws));

const MAX_COMMITS = 20;
const LOG_FORMAT = '--format=%h%x1f%ct%x1f%s';

export function parseLog(out: string): GitCommit[] {
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [hash, ct, ...subject] = l.split('\x1f');
      return { hash, subject: subject.join('\x1f'), at: Number(ct) * 1000 };
    });
}

export async function gitRoute(
  cwd: string,
  route: string,
  query: URLSearchParams,
  body: Record<string, unknown> | null,
) {
  if (route === 'status') return gitStatus(cwd);
  if (route === 'branch') return branchDiff(cwd, query.get('base'), query.get('ws') !== '0', query.get('scope'));
  if (route === 'branches') return branchList(cwd);
  if (route === 'log') return gitLog(cwd, query);
  if (route === 'show') return commitDiff(cwd, query.get('hash') ?? '', query.get('ws') !== '0');
  if (route === 'diff') return { diff: await diff(cwd, query.get('path') ?? '', query.get('staged') === 'true') };
  if (!body) throw new Error('Use POST');
  return gitWrite(cwd, route, body);
}

async function gitLog(cwd: string, query: URLSearchParams) {
  const since = Number(query.get('since'));
  if (!query.get('since') || !Number.isFinite(since) || since < 0)
    throw new Error('since must be a time in milliseconds');
  return {
    commits: parseLog(
      await git(
        cwd,
        ['log', `--since=${new Date(since).toISOString()}`, `--max-count=${MAX_COMMITS}`, LOG_FORMAT],
        [0, 128],
      ),
    ),
  };
}

async function gitWrite(cwd: string, route: string, body: Record<string, unknown>) {
  if (route === 'commit') {
    const message = String(body.message ?? '');
    if (!message.trim()) throw new Error('Commit message is empty');
    await refuseMarks(cwd, body);
    await guardedGit(cwd, ['commit', '-q', '-m', message]);
    return { ok: true };
  }
  if (route === 'bring-back')
    return { ok: true, ...(await bringBack(cwd, String(body.id ?? ''), body.force === true)) };
  const paths = relPaths(cwd, body.paths);
  if (route === 'discard') return { ok: true, ...(await discard(cwd, paths)) };
  if (route === 'revert') return { ok: true, ...(await revert(cwd, paths)) };
  if (route === 'stage') await guardedFiles(cwd, ['add', '-A', '--', ...paths]);
  else if (route === 'unstage') await guardedFiles(cwd, ['reset', '-q', '--', ...paths]);
  else throw new NotFound(`Unknown git action: ${route}`);
  return { ok: true };
}
