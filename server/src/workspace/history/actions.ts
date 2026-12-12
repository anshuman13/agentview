import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from '../git.js';
import { execText } from '../../execText.js';
import { safeResolve } from '../paths.js';
import { arg, type Body, exists, isAncestor, newRefName, pushed, text } from './actionArgs.js';
import { CONFLICT_ACTIONS } from './conflicts.js';
import { operation } from './graph.js';
import { guardedGit } from './guard.js';
import { writing } from './gitExec.js';
import { applyPatch } from './patch.js';
import { clearOriginTags } from './refs.js';
import { REWRITE_ACTIONS } from './rewrite.js';
import { STASH_ACTIONS } from './stash.js';

const MERGE_MODES: Record<string, string[]> = {
  default: ['--no-edit'],
  ff: ['--ff-only'],
  'no-ff': ['--no-ff', '--no-edit'],
  squash: ['--squash'],
};

function mergeMode(mode: unknown) {
  const key = mode === undefined ? 'default' : String(mode);
  const flags = Object.hasOwn(MERGE_MODES, key) ? MERGE_MODES[key] : null;
  if (!flags) throw new Error('mode must be default, ff, no-ff or squash');
  return flags;
}

// A merge commit is picked or reverted against its first parent.
async function mainline(cwd: string, hash: string) {
  const parents = (await git(cwd, ['rev-list', '--parents', '-n', '1', hash])).trim().split(' ');
  return parents.length > 2 ? ['-m', '1'] : [];
}

// Several commits in one `git cherry-pick`, oldest first; merges and commits already on HEAD are refused.
async function cherryPickMany(cwd: string, hashes: unknown[]) {
  if (hashes.length < 2 || hashes.some((h) => typeof h !== 'string' || !/^[0-9a-f]{4,40}$/.test(h)))
    throw new Error('Pick two or more commits');
  const rows = (await git(cwd, ['show', '-s', '--format=%ct %H %P', ...(hashes as string[])]))
    .trim()
    .split('\n')
    .map((line) => line.split(' ').filter(Boolean));
  if (rows.some((r) => r.length > 3)) throw new Error('Cherry-pick merge commits one at a time');
  for (const [, hash] of rows)
    if ((await git(cwd, ['rev-list', '--count', `HEAD..${hash}`])).trim() === '0')
      throw new Error(`${hash.slice(0, 7)} is already on the current branch`);
  const order = rows.sort((a, b) => Number(a[0]) - Number(b[0])).map((r) => r[1]);
  return guardedGit(cwd, ['cherry-pick', ...order]);
}

// Git refuses a checkout or pull that would overwrite local edits or untracked files; name the files so the app can
// offer to stash them (with untracked files when any are in the way).
async function unblocked(what: 'checkout' | 'pull', run: Promise<string>) {
  try {
    return await run;
  } catch (err) {
    const lines = String((err as Error).message).split('\n');
    const kind = (l: string) =>
      /Your local changes to the following files would be overwritten/.test(l)
        ? 'changed'
        : /The following untracked working tree files would be (overwritten|removed)/.test(l)
          ? 'untracked'
          : null;
    const kinds = new Set(lines.map(kind).filter(Boolean));
    if (!kinds.size) throw err;
    const at = lines.findIndex((l) => kind(l));
    const files = lines
      .slice(at + 1)
      .filter((l) => /^\s/.test(l))
      .map((l) => l.trim());
    const n = files.length === 1 ? '1 file' : `${files.length} files`;
    const who = !kinds.has('untracked')
      ? `Local changes to ${n}`
      : kinds.has('changed')
        ? `Local changes and untracked files (${n})`
        : `Untracked files (${n})`;
    throw new Error([`${who} block the ${what}`, ...files].join('\n'));
  }
}

const checkout = (cwd: string, body: Body) => unblocked('checkout', checkoutRef(cwd, body));

// A remote branch with no local branch of its short name checks out a new tracking branch.
async function checkoutRef(cwd: string, body: Body) {
  const ref = arg(body, 'ref');
  const remote = await exists(cwd, `refs/remotes/${ref}`);
  const local = ref.slice(ref.indexOf('/') + 1);
  if (remote && !(await exists(cwd, `refs/heads/${local}`))) return guardedGit(cwd, ['checkout', '-q', '--track', ref]);
  if (remote) return guardedGit(cwd, ['checkout', '-q', local, '--']);
  const branch = await exists(cwd, `refs/heads/${ref}`);
  return guardedGit(cwd, ['checkout', '-q', ...(branch ? [] : ['--detach']), ref, '--']);
}

// A pull or rebase that stops on conflicts leaves a rebase for the banner; git prints the conflicts on stdout.
async function rebasing(cwd: string, args: string[], what: string) {
  try {
    return await guardedGit(cwd, args);
  } catch (err) {
    if ((await operation(cwd)) === 'rebase') throw new Error(`${what} stopped on conflicts`);
    throw err;
  }
}

// A merge or pull that stops on conflicts leaves MERGE_HEAD for the banner; git prints the conflicts on stdout.
async function merging(cwd: string, args: string[], what: string) {
  try {
    return await guardedGit(cwd, args);
  } catch (err) {
    if (await exists(cwd, 'MERGE_HEAD')) throw new Error(`${what} stopped on conflicts`);
    throw err;
  }
}

// Add untracked paths to the repo root .gitignore, anchored at the root; a folder ends in /.
async function ignore(cwd: string, body: Body) {
  const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === 'string' && !!p) : [];
  if (!paths.length) throw new Error('Pick a file');
  const top = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  const lines: string[] = [];
  for (const p of paths) {
    const file = path.relative(top, safeResolve(cwd, p)).split(path.sep).join('/');
    if (!file) throw new Error('Pick a file');
    if ((await git(cwd, ['ls-files', '--', p])).trim()) throw new Error(`${p} is tracked; untrack it first`);
    lines.push(`/${file}${p.endsWith('/') ? '/' : ''}`);
  }
  const target = path.join(top, '.gitignore');
  const old = existsSync(target) ? readFileSync(target, 'utf8') : '';
  const have = new Set(old.split('\n').map((l) => l.trim()));
  const add = [...new Set(lines)].filter((l) => !have.has(l));
  if (add.length) writeFileSync(target, `${old}${old && !old.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`);
}

// Undo HEAD with a soft reset so its changes come back staged; only a local, single-parent commit.
async function undoCommit(cwd: string, body: Body) {
  const head = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
  const hash = text(body, 'hash');
  if (hash && !head.startsWith(hash)) throw new Error('HEAD has moved; reload and try again');
  const parents = (await git(cwd, ['rev-list', '--parents', '-n', '1', 'HEAD'])).trim().split(' ').length - 1;
  if (parents === 0) throw new Error('The first commit cannot be undone');
  if (parents > 1) throw new Error('A merge commit cannot be undone');
  if ((await git(cwd, ['branch', '-r', '--contains', 'HEAD'])).trim()) throw new Error('This commit is already pushed');
  const message = (await git(cwd, ['log', '-1', '--format=%B', 'HEAD'])).trim();
  await guardedGit(cwd, ['reset', '--soft', 'HEAD~1']);
  return { message };
}

// Reword HEAD and add the staged files to it; only a local, non-merge commit.
async function amendCommit(cwd: string, body: Body) {
  const message = String(body.message ?? '');
  if (!message.trim()) throw new Error('Commit message is empty');
  const parents = (await git(cwd, ['rev-list', '--parents', '-n', '1', 'HEAD'])).trim().split(' ').length - 1;
  if (parents > 1) throw new Error('A merge commit cannot be amended');
  if ((await git(cwd, ['branch', '-r', '--contains', 'HEAD'])).trim()) throw new Error('This commit is already pushed');
  return guardedGit(cwd, ['commit', '--amend', '-q', '-m', message]);
}

// One `git revert` per commit, newest first; a conflict stops the run with REVERT_HEAD for the banner.
async function revertMany(cwd: string, hashes: unknown[]) {
  if (hashes.length < 2 || hashes.some((h) => typeof h !== 'string' || !/^[0-9a-f]{4,40}$/.test(h)))
    throw new Error('Pick two or more commits');
  const rows: [string, number][] = [];
  for (const hash of (await git(cwd, ['rev-parse', ...(hashes as string[]).map((h) => `${h}^{commit}`)]))
    .trim()
    .split('\n')) {
    if (!(await isAncestor(cwd, hash))) throw new Error(`${hash.slice(0, 7)} is not on the current branch`);
    rows.push([hash, Number(await git(cwd, ['rev-list', '--count', hash]))]);
  }
  for (const [hash] of rows.sort((a, b) => b[1] - a[1]))
    await guardedGit(cwd, ['revert', '--no-edit', ...(await mainline(cwd, hash)), hash]);
  return { ok: true };
}

// Move the current branch to `hash`: soft keeps the changes staged, mixed unstaged. Never hard.
async function reset(cwd: string, body: Body) {
  const mode = text(body, 'mode');
  if (mode !== 'soft' && mode !== 'mixed') throw new Error('mode must be soft or mixed');
  const hash = arg(body, 'hash', 'commit');
  if (!(await exists(cwd, `${hash}^{commit}`))) throw new Error(`No commit ${hash}`);
  return guardedGit(cwd, ['reset', `--${mode}`, hash]);
}

// Bring `path` back staged as it was in `hash`; a file that commit deleted comes from its parent.
async function restoreFile(cwd: string, body: Body) {
  const hash = arg(body, 'hash', 'commit');
  const file = text(body, 'path');
  if (!file) throw new Error('Pick a file');
  const from = (await exists(cwd, `${hash}:${file}`))
    ? hash
    : (await exists(cwd, `${hash}^:${file}`))
      ? `${hash}^`
      : '';
  if (!from) throw new Error(`${file} is not in ${hash.slice(0, 7)}`);
  return guardedGit(cwd, ['checkout', from, '--', file]);
}

// Write `content` as the file's index text under its mode. Refused for an untracked or conflicted file, and for one
// not in HEAD when unstaging.
async function writeIndex(cwd: string, body: Body, unstage: boolean) {
  const file = path.relative(cwd, safeResolve(cwd, text(body, 'path')));
  if (!file || typeof body.content !== 'string') throw new Error('Pick a file');
  const entries = (await git(cwd, ['ls-files', '-s', '--', file])).split('\n').filter(Boolean);
  if (!entries.length) throw new Error(`${file} is not tracked: stage the whole file`);
  const [mode, , stage] = entries[0].split(/\s/);
  if (entries.length > 1 || stage !== '0') throw new Error(`${file} has conflicts: resolve them first`);
  if (unstage && !(await exists(cwd, `HEAD:${file}`)))
    throw new Error(`${file} is not in HEAD: unstage the whole file`);
  const blob = (
    await execText('git', ['hash-object', '-w', '--stdin', `--path=${file}`], {
      cwd,
      input: body.content,
    })
  ).trim();
  return guardedGit(cwd, ['update-index', '--cacheinfo', `${mode},${blob},${file}`]);
}

// Stage one change block: `content` is the file's index text with that block applied.
const stageHunk = (cwd: string, body: Body) => writeIndex(cwd, body, false);

// Unstage one change block: `content` is the file's index text with that block put back to its HEAD lines.
const unstageHunk = (cwd: string, body: Body) => writeIndex(cwd, body, true);

// Worktree paths from `git worktree list`; the first is the main worktree.
async function worktreePaths(cwd: string) {
  const out = await git(cwd, ['worktree', 'list', '--porcelain']);
  return out
    .split('\n')
    .filter((l) => l.startsWith('worktree '))
    .map((l) => path.resolve(l.slice('worktree '.length)));
}

// A worktree for a branch, or for a new branch `name` at commit `at`; default path `<parent>/<repo>.worktrees/<branch>`.
async function worktreeAdd(cwd: string, body: Body) {
  const name = text(body, 'name') ? await newRefName(cwd, body, 'branch') : '';
  const branch = name || arg(body, 'branch');
  if (!name && !(await exists(cwd, `refs/heads/${branch}`))) throw new Error(`No branch ${branch}`);
  const [main] = await worktreePaths(cwd);
  const dir = text(body, 'path')
    ? path.resolve(main, text(body, 'path'))
    : path.join(path.dirname(main), `${path.basename(main)}.worktrees`, branch);
  if (existsSync(dir)) throw new Error(`${dir} already exists`);
  await guardedGit(
    cwd,
    name ? ['worktree', 'add', '-b', name, dir, arg(body, 'at', 'commit')] : ['worktree', 'add', dir, branch],
  );
  return dir;
}

// Remove a linked worktree; never the main or current one, never forced, so a dirty one keeps git's error.
async function worktreeRemove(cwd: string, body: Body) {
  const dir = path.resolve(arg(body, 'path', 'worktree'));
  const [main, ...linked] = await worktreePaths(cwd);
  const top = path.resolve((await git(cwd, ['rev-parse', '--show-toplevel'])).trim());
  if (dir === main) throw new Error('The main worktree cannot be removed');
  if (dir === top) throw new Error('The current worktree cannot be removed');
  if (!linked.includes(dir)) throw new Error(`No worktree at ${dir}`);
  return guardedGit(cwd, ['worktree', 'remove', dir]);
}

// Add a remote and fetch it; the name is checked as a ref component.
async function remoteAdd(cwd: string, body: Body) {
  const name = arg(body, 'name', 'remote name');
  const url = arg(body, 'url', 'remote URL');
  await git(cwd, ['check-ref-format', `refs/remotes/${name}/x`]).catch(() => {
    throw new Error(`Not a valid remote name: ${name}`);
  });
  if (name.includes('/')) throw new Error(`Not a valid remote name: ${name}`);
  if ((await git(cwd, ['remote'])).split('\n').includes(name)) throw new Error(`Remote ${name} already exists`);
  await guardedGit(cwd, ['remote', 'add', name, url]);
  return guardedGit(cwd, ['fetch', name]);
}

// Remove a remote; never the current branch's upstream remote.
async function remoteRemove(cwd: string, body: Body) {
  const name = arg(body, 'name', 'remote');
  if (!(await git(cwd, ['remote'])).split('\n').includes(name)) throw new Error(`No remote ${name}`);
  const branch = (await git(cwd, ['branch', '--show-current'])).trim();
  const upstream = branch ? (await git(cwd, ['config', '--get', `branch.${branch}.remote`], [0, 1])).trim() : '';
  if (upstream === name) throw new Error(`${name} is the upstream of ${branch}`);
  return guardedGit(cwd, ['remote', 'remove', name]);
}

// Push the current branch; one with no upstream sets it on origin. Never forced.
async function push(cwd: string) {
  const upstream = await git(cwd, ['rev-parse', '--abbrev-ref', '@{u}'], [0, 128]);
  return upstream.trim() ? guardedGit(cwd, ['push']) : guardedGit(cwd, ['push', '-u', 'origin', 'HEAD']);
}

const branchConfig = async (cwd: string, name: string) => ({
  remote: (await git(cwd, ['config', '--get', `branch.${name}.remote`], [0, 1])).trim(),
  merge: (await git(cwd, ['config', '--get', `branch.${name}.merge`], [0, 1])).trim(),
});

async function localBranch(cwd: string, body: Body) {
  const name = arg(body, 'name', 'branch');
  if (!(await exists(cwd, `refs/heads/${name}`))) throw new Error(`No branch ${name}`);
  return name;
}

// Push a local branch, checked out or not, to its upstream; one with no upstream sets it on origin. Never forced.
async function pushBranch(cwd: string, body: Body) {
  const name = await localBranch(cwd, body);
  const { remote, merge } = await branchConfig(cwd, name);
  if (remote && remote !== '.' && merge.startsWith('refs/heads/'))
    return guardedGit(cwd, ['push', remote, `refs/heads/${name}:${merge}`]);
  return guardedGit(cwd, ['push', '-u', 'origin', `refs/heads/${name}:refs/heads/${name}`]);
}

// Move a branch other than the checked out one up to its upstream as last fetched; git refuses a non fast-forward.
async function ffBranch(cwd: string, body: Body) {
  const name = await localBranch(cwd, body);
  if ((await git(cwd, ['symbolic-ref', '-q', '--short', 'HEAD'], [0, 1])).trim() === name)
    throw new Error(`${name} is checked out: pull instead`);
  const upstream = (await git(cwd, ['rev-parse', '--symbolic-full-name', `${name}@{u}`], [0, 128])).trim();
  if (!upstream) throw new Error(`${name} has no upstream`);
  return guardedGit(cwd, ['fetch', '.', `${upstream}:refs/heads/${name}`]);
}

// Track a remote branch, or with an empty `upstream` stop tracking.
async function setUpstream(cwd: string, body: Body) {
  const name = await localBranch(cwd, body);
  if (!text(body, 'upstream')) return guardedGit(cwd, ['branch', '--unset-upstream', name]);
  const upstream = arg(body, 'upstream', 'remote branch');
  if (!(await exists(cwd, `refs/remotes/${upstream}`))) throw new Error(`No remote branch ${upstream}`);
  return guardedGit(cwd, ['branch', `--set-upstream-to=${upstream}`, name]);
}

// Push the current branch's upstream up to `hash`, an unpushed commit on HEAD's first-parent line; newer commits stay local. Never forced.
async function pushTo(cwd: string, body: Body) {
  const hash = (await git(cwd, ['rev-parse', '--verify', `${arg(body, 'hash', 'commit')}^{commit}`])).trim();
  const branch = (await git(cwd, ['symbolic-ref', '-q', '--short', 'HEAD'], [0, 1])).trim();
  const remote = branch ? (await git(cwd, ['config', '--get', `branch.${branch}.remote`], [0, 1])).trim() : '';
  const merge = branch ? (await git(cwd, ['config', '--get', `branch.${branch}.merge`], [0, 1])).trim() : '';
  if (!remote || !merge.startsWith('refs/heads/')) throw new Error('Push the branch first');
  const line = (await git(cwd, ['rev-list', '--first-parent', '--max-count=1000', 'HEAD'])).trim().split('\n');
  if (!line.includes(hash)) throw new Error('This commit is not on the current branch');
  if (await pushed(cwd, hash)) throw new Error('This commit is already pushed');
  return guardedGit(cwd, ['push', remote, `${hash}:${merge}`]);
}

// `git branch -d`, or `-D` with `force`. An unmerged branch's refusal says how many commits only it has, counted
// from its upstream as git does, or HEAD without one.
async function deleteBranch(cwd: string, body: Body) {
  const name = arg(body, 'name', 'branch');
  if (!(await exists(cwd, `refs/heads/${name}`))) throw new Error(`No branch ${name}`);
  if (body.force) return guardedGit(cwd, ['branch', '-D', name]);
  try {
    return await guardedGit(cwd, ['branch', '-d', name]);
  } catch (err) {
    if (!/not fully merged/.test(String(err))) throw err;
    const base = (await exists(cwd, `${name}@{u}`)) ? `${name}@{u}` : 'HEAD';
    const n = (await git(cwd, ['rev-list', '--count', `${base}..refs/heads/${name}`])).trim();
    throw new Error(`Branch ${name} is not fully merged: ${n} ${n === '1' ? 'commit is' : 'commits are'} only on it`);
  }
}

// Delete local branches whose upstream is gone, except the current one and any checked out in a worktree.
async function deleteGone(cwd: string) {
  const out = await git(cwd, ['for-each-ref', '--format=%(refname:short) %(upstream:track)', 'refs/heads']);
  const held = (await git(cwd, ['worktree', 'list', '--porcelain']))
    .split('\n')
    .filter((l) => l.startsWith('branch refs/heads/'))
    .map((l) => l.slice('branch refs/heads/'.length));
  const gone = out
    .split('\n')
    .filter((l) => l.endsWith(' [gone]'))
    .map((l) => l.slice(0, -' [gone]'.length))
    .filter((b) => !held.includes(b));
  for (const b of gone) await guardedGit(cwd, ['branch', '-D', b]);
  return { deleted: gone };
}

// A stale index.lock left by a crashed or killed git: only that one file, and never while a Source Control write runs.
async function removeLock(cwd: string) {
  if (writing(cwd)) throw new Error('A git command is still running here; wait for it or stop it in Git Output');
  const file = path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-path', 'index.lock'])).trim());
  if (!existsSync(file)) throw new Error('There is no index.lock to remove');
  unlinkSync(file);
  return { ok: true, path: file };
}

const ACTIONS: Record<string, (cwd: string, body: Body) => Promise<unknown>> = {
  fetch: (cwd, body) =>
    guardedGit(cwd, text(body, 'remote') ? ['fetch', '--prune', arg(body, 'remote')] : ['fetch', '--all', '--prune']),
  pull: (cwd) => unblocked('pull', guardedGit(cwd, ['pull', '--ff-only'])),
  'pull-rebase': (cwd) => rebasing(cwd, ['pull', '--rebase'], 'Pull with rebase'),
  'pull-merge': (cwd) => unblocked('pull', merging(cwd, ['pull', '--no-rebase', '--no-edit'], 'Pull with merge')),
  push,
  'push-to': pushTo,
  'push-branch': pushBranch,
  'ff-branch': ffBranch,
  'set-upstream': setUpstream,
  // After a rebase: overwrite the upstream only when it is still where the last fetch saw it.
  'push-force': async (cwd) => {
    const upstream = await git(cwd, ['rev-parse', '--abbrev-ref', '@{u}'], [0, 128]);
    if (!upstream.trim()) throw new Error('This branch has no upstream to force push to');
    return guardedGit(cwd, ['push', '--force-with-lease']);
  },
  checkout,
  'create-branch': async (cwd, body) => {
    const name = await newRefName(cwd, body, 'branch');
    const at = arg(body, 'at', 'commit');
    return guardedGit(cwd, body.checkout ? ['checkout', '-q', '-b', name, at] : ['branch', name, at]);
  },
  'create-tag': async (cwd, body) => {
    const name = await newRefName(cwd, body, 'tag');
    const at = arg(body, 'at', 'commit');
    const message = text(body, 'message');
    return guardedGit(cwd, message ? ['tag', '-a', '-m', message, name, at] : ['tag', name, at]);
  },
  'push-tag': async (cwd, body) => {
    const name = arg(body, 'name', 'tag');
    if (!(await exists(cwd, `refs/tags/${name}`))) throw new Error(`No tag ${name}`);
    return guardedGit(cwd, ['push', 'origin', `refs/tags/${name}`]);
  },
  'delete-branch': deleteBranch,
  'delete-gone': deleteGone,
  'rename-branch': async (cwd, body) => {
    const from = arg(body, 'from', 'branch');
    if (!(await exists(cwd, `refs/heads/${from}`))) throw new Error(`No branch ${from}`);
    const name = await newRefName(cwd, body, 'branch');
    if (await exists(cwd, `refs/heads/${name}`)) throw new Error(`Branch ${name} already exists`);
    return guardedGit(cwd, ['branch', '-m', from, name]);
  },
  'delete-remote-branch': async (cwd, body) => {
    const ref = arg(body, 'ref', 'remote branch');
    const remote = ref.slice(0, ref.indexOf('/'));
    const branch = ref.slice(ref.indexOf('/') + 1);
    if (!remote || !branch || !(await exists(cwd, `refs/remotes/${ref}`))) throw new Error(`No remote branch ${ref}`);
    return guardedGit(cwd, ['push', remote, '--delete', branch]);
  },
  'delete-tag': async (cwd, body) => {
    const name = arg(body, 'name', 'tag');
    if (!(await exists(cwd, `refs/tags/${name}`))) throw new Error(`No tag ${name}`);
    return guardedGit(cwd, ['tag', '-d', name]);
  },
  'delete-remote-tag': async (cwd, body) => {
    const name = arg(body, 'name', 'tag');
    if (/[*?[\\]/.test(name)) throw new Error(`No tag ${name} on origin`);
    const out = await git(cwd, ['ls-remote', '--tags', 'origin', `refs/tags/${name}`], [0], {
      GIT_TERMINAL_PROMPT: '0',
    });
    if (!out.trim()) throw new Error(`No tag ${name} on origin`);
    return guardedGit(cwd, ['push', 'origin', '--delete', `refs/tags/${name}`]);
  },
  merge: (cwd, body) => {
    const ref = arg(body, 'ref', 'branch');
    return merging(cwd, ['merge', ...mergeMode(body.mode), ref], `Merging ${ref}`);
  },
  rebase: (cwd, body) => {
    const ref = arg(body, 'ref', 'branch');
    return rebasing(cwd, ['rebase', ref], `Rebasing onto ${ref}`);
  },
  'cherry-pick': async (cwd, body) => {
    if (Array.isArray(body.hashes)) return cherryPickMany(cwd, body.hashes);
    const hash = arg(body, 'hash', 'commit');
    return guardedGit(cwd, ['cherry-pick', ...(await mainline(cwd, hash)), hash]);
  },
  'revert-commit': async (cwd, body) => {
    if (Array.isArray(body.hashes)) return revertMany(cwd, body.hashes);
    const hash = arg(body, 'hash', 'commit');
    return guardedGit(cwd, ['revert', '--no-edit', ...(await mainline(cwd, hash)), hash]);
  },
  'remote-add': remoteAdd,
  'remote-remove': remoteRemove,
  'worktree-add': worktreeAdd,
  'worktree-remove': worktreeRemove,
  'undo-commit': undoCommit,
  reset,
  'restore-file': restoreFile,
  'stage-hunk': stageHunk,
  'unstage-hunk': unstageHunk,
  'apply-patch': applyPatch,
  'remove-lock': removeLock,
  ignore,
  ...STASH_ACTIONS,
  ...REWRITE_ACTIONS,
  ...CONFLICT_ACTIONS,
};

// Continue (no editor: git's prepared message) or abort a stopped cherry-pick, revert, merge or rebase.
for (const op of ['cherry-pick', 'revert', 'merge', 'rebase']) {
  ACTIONS[`${op}-continue`] = (cwd) => guardedGit(cwd, [op, '--continue'], undefined, { GIT_EDITOR: 'true' });
  ACTIONS[`${op}-abort`] = (cwd) => guardedGit(cwd, [op, '--abort']);
}
// git rebase --continue prints why it stopped on stdout; the error alone says only "code 1".
ACTIONS['rebase-continue'] = (cwd) =>
  guardedGit(cwd, ['rebase', '--continue'], undefined, {
    GIT_EDITOR: 'true',
  }).catch(async (err) => {
    if ((await operation(cwd)) === 'rebase')
      throw new Error('Resolve the conflicts and stage the files, then continue');
    throw err;
  });
ACTIONS['rebase-skip'] = (cwd) => guardedGit(cwd, ['rebase', '--skip'], undefined, { GIT_EDITOR: 'true' });

// Actions after which the cached origin tag set is stale.
const TAG_STATE = new Set([
  'fetch',
  'pull',
  'pull-rebase',
  'pull-merge',
  'push-tag',
  'create-tag',
  'delete-tag',
  'delete-remote-tag',
  'remote-add',
  'remote-remove',
]);

// The Source Control write actions; undefined for a route that is not one of them.
export function historyAction(cwd: string, route: string, body: Body) {
  const run = route === 'commit' && body.amend ? amendCommit : Object.hasOwn(ACTIONS, route) ? ACTIONS[route] : null;
  if (!run) return undefined;
  return (async () => {
    const result = await run(cwd, body).finally(() => TAG_STATE.has(route) && clearOriginTags(cwd));
    return {
      ok: true,
      ...(result && typeof result === 'object' ? result : {}),
    };
  })();
}
