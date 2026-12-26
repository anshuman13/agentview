import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from '../git.js';
import { execText } from '../../execText.js';
import { changedSettings, holdsText, looseCommits } from '../holds.js';
import { safeResolve } from '../paths.js';
import { arg, type Body, commitHashes, exists, isAncestor, newRefName, pushed, text } from './actionArgs.js';
import { CONFLICT_ACTIONS } from './conflicts.js';
import { operation } from './graph.js';
import { guardedGit, guardedRun } from './guard.js';
import { LITERAL, writing } from './gitExec.js';
import { refuseMarks } from './marks.js';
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

async function mainline(cwd: string, hash: string) {
  const parents = (await git(cwd, ['rev-list', '--parents', '-n', '1', hash])).trim().split(' ');
  return parents.length > 2 ? ['-m', '1'] : [];
}

async function cherryPickMany(cwd: string, hashes: unknown[]) {
  const rows = (await git(cwd, ['show', '-s', '--format=%ct %H %P', ...commitHashes(hashes)]))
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
async function unblocked(what: 'checkout' | 'pull', run: Promise<unknown>) {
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

async function checkoutRef(cwd: string, body: Body) {
  const ref = arg(body, 'ref');
  const remote = await exists(cwd, `refs/remotes/${ref}`);
  const local = ref.slice(ref.indexOf('/') + 1);
  if (remote && !(await exists(cwd, `refs/heads/${local}`))) return guardedGit(cwd, ['checkout', '-q', '--track', ref]);
  if (remote) return guardedGit(cwd, ['checkout', '-q', local, '--']);
  const branch = await exists(cwd, `refs/heads/${ref}`);
  return guardedGit(cwd, ['checkout', '-q', ...(branch ? [] : ['--detach']), ref, '--']);
}

async function rebasing(cwd: string, args: string[], what: string) {
  try {
    return await guardedGit(cwd, args);
  } catch (err) {
    if ((await operation(cwd)) === 'rebase') throw new Error(`${what} stopped on conflicts`);
    throw err;
  }
}

async function merging(cwd: string, run: Promise<unknown>, what: string) {
  try {
    return await run;
  } catch (err) {
    if (await exists(cwd, 'MERGE_HEAD')) throw new Error(`${what} stopped on conflicts`);
    throw err;
  }
}

// Runs a command that puts the changes set aside by an autostash back at its end. When they clash git still succeeds and
// keeps them in the stash, so `clash` then holds what it said. `kept` is that entry's hash once the changes are in the
// files too, both texts in each, so that the entry can go when they are solved.
async function puttingBack(cwd: string, args: string[], env?: Record<string, string>) {
  const list = async () => (await git(cwd, ['stash', 'list', '--format=%H %P %gs'])).trim().split('\n');
  const [before, head] = [await list(), (await git(cwd, ['rev-parse', 'HEAD'], [0, 128])).trim()];
  const { stderr } = await guardedRun(cwd, args, undefined, env);
  // Worktrees share the stash, so another entry may have come meanwhile. Ours was made on the commit from before.
  const made = (await list()).filter(
    (l) => !before.includes(l) && l.split(' ')[1] === head && l.endsWith(' autostash'),
  );
  if (!made.length) return {};
  const torn = (await git(cwd, ['ls-files', '-u'])).trim();
  return { clash: stderr.trim(), ...(torn && made.length === 1 && { kept: made[0].split(' ')[0] }) };
}

// How many of the upstream's commits the branch did not have at `before`. None when git cannot say.
async function cameIn(cwd: string, before: string) {
  const args = ['rev-list', '--count', '@{u}', ...(before ? [`^${before}`] : [])];
  const count = (await git(cwd, args).catch(() => '')).trim();
  return count ? { pulled: Number(count) } : {};
}

// `autostash` sets uncommitted changes aside for the pull, in one command.
async function pulling(cwd: string, body: Body, flags: string[]) {
  const before = (await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD'], [0, 1])).trim();
  const args = ['pull', ...flags];
  const left = body.autostash === true ? await puttingBack(cwd, [...args, '--autostash']) : {};
  if (body.autostash !== true) await guardedGit(cwd, args);
  return { ...left, ...(await cameIn(cwd, before)) };
}

async function ignore(cwd: string, body: Body) {
  const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === 'string' && !!p) : [];
  if (!paths.length) throw new Error('Pick a file');
  // git names the top folder without links, so a path relative to it is built from the prefix of `cwd` instead.
  const [top = '', prefix = ''] = (await git(cwd, ['rev-parse', '--show-toplevel', '--show-prefix'])).split('\n');
  const lines: string[] = [];
  for (const p of paths) {
    const file = path.join(prefix, path.relative(cwd, safeResolve(cwd, p)));
    if (file === '.') throw new Error('Pick a file');
    if ((await git(cwd, ['ls-files', '--', p], [0], LITERAL)).trim())
      throw new Error(`${p} is tracked; untrack it first`);
    lines.push(`/${file}${p.endsWith('/') ? '/' : ''}`);
  }
  const target = path.join(top, '.gitignore');
  const old = existsSync(target) ? readFileSync(target, 'utf8') : '';
  const have = new Set(old.split('\n').map((l) => l.trim()));
  const add = [...new Set(lines)].filter((l) => !have.has(l));
  if (add.length) writeFileSync(target, `${old}${old && !old.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`);
}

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

async function amendCommit(cwd: string, body: Body) {
  const message = String(body.message ?? '');
  if (!message.trim()) throw new Error('Commit message is empty');
  const parents = (await git(cwd, ['rev-list', '--parents', '-n', '1', 'HEAD'])).trim().split(' ').length - 1;
  if (parents > 1) throw new Error('A merge commit cannot be amended');
  if ((await git(cwd, ['branch', '-r', '--contains', 'HEAD'])).trim()) throw new Error('This commit is already pushed');
  await refuseMarks(cwd, body);
  return guardedGit(cwd, ['commit', '--amend', '-q', '-m', message]);
}

async function revertMany(cwd: string, hashes: unknown[]) {
  const rows: [string, number][] = [];
  for (const hash of (await git(cwd, ['rev-parse', ...commitHashes(hashes).map((h) => `${h}^{commit}`)]))
    .trim()
    .split('\n')) {
    if (!(await isAncestor(cwd, hash))) throw new Error(`${hash.slice(0, 7)} is not on the current branch`);
    rows.push([hash, Number(await git(cwd, ['rev-list', '--count', hash]))]);
  }
  for (const [hash] of rows.sort((a, b) => b[1] - a[1]))
    await guardedGit(cwd, ['revert', '--no-edit', ...(await mainline(cwd, hash)), hash]);
  return { ok: true };
}

async function reset(cwd: string, body: Body) {
  const mode = text(body, 'mode');
  if (mode !== 'soft' && mode !== 'mixed') throw new Error('mode must be soft or mixed');
  const hash = arg(body, 'hash', 'commit');
  if (!(await exists(cwd, `${hash}^{commit}`))) throw new Error(`No commit ${hash}`);
  return guardedGit(cwd, ['reset', `--${mode}`, hash]);
}

async function restoreFile(cwd: string, body: Body) {
  const hash = arg(body, 'hash', 'commit');
  const file = text(body, 'path');
  if (!file) throw new Error('Pick a file');
  const from = (await exists(cwd, `${hash}:./${file}`))
    ? hash
    : (await exists(cwd, `${hash}^:./${file}`))
      ? `${hash}^`
      : '';
  if (!from) throw new Error(`${file} is not in ${hash.slice(0, 7)}`);
  return guardedGit(cwd, ['checkout', from, '--', file], undefined, LITERAL);
}

async function writeIndex(cwd: string, body: Body, unstage: boolean) {
  const file = path.relative(cwd, safeResolve(cwd, text(body, 'path')));
  if (!file || typeof body.content !== 'string') throw new Error('Pick a file');
  const entries = (await git(cwd, ['ls-files', '-s', '--', file], [0], LITERAL)).split('\n').filter(Boolean);
  if (!entries.length) throw new Error(`${file} is not tracked: stage the whole file`);
  const [mode, , stage] = entries[0].split(/\s/);
  if (entries.length > 1 || stage !== '0') throw new Error(`${file} has conflicts: resolve them first`);
  if (unstage && !(await exists(cwd, `HEAD:./${file}`)))
    throw new Error(`${file} is not in HEAD: unstage the whole file`);
  const blob = (
    await execText('git', ['hash-object', '-w', '--stdin', `--path=${file}`], {
      cwd,
      input: body.content,
    })
  ).trim();
  // `--cacheinfo` takes the name from the repository's root.
  const prefix = (await git(cwd, ['rev-parse', '--show-prefix'])).replace(/\n$/, '');
  return guardedGit(cwd, ['update-index', '--cacheinfo', `${mode},${blob},${prefix}${file}`]);
}

const stageHunk = (cwd: string, body: Body) => writeIndex(cwd, body, false);

const unstageHunk = (cwd: string, body: Body) => writeIndex(cwd, body, true);

async function worktreePaths(cwd: string) {
  const out = await git(cwd, ['worktree', 'list', '--porcelain']);
  return out
    .split('\n')
    .filter((l) => l.startsWith('worktree '))
    .map((l) => path.resolve(l.slice('worktree '.length)));
}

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

// Remove a linked worktree; never the main or current one, never forced, so a dirty one keeps git's error. git
// itself says nothing of commits on no branch or a changed .env.
async function worktreeRemove(cwd: string, body: Body) {
  const dir = path.resolve(arg(body, 'path', 'worktree'));
  const [main, ...linked] = await worktreePaths(cwd);
  const top = path.resolve((await git(cwd, ['rev-parse', '--show-toplevel'])).trim());
  if (dir === main) throw new Error('The main worktree cannot be removed');
  if (dir === top) throw new Error('The current worktree cannot be removed');
  if (!linked.includes(dir)) throw new Error(`No worktree at ${dir}`);
  if (existsSync(dir)) {
    const [loose, settings] = await Promise.all([looseCommits(dir), changedSettings(main, dir)]);
    if (loose.length || settings.length)
      throw new Error(
        holdsText({ ...(loose.length && { noBranch: loose.length }), ...(settings.length && { settings }) }),
      );
  }
  return guardedGit(cwd, ['worktree', 'remove', dir]);
}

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

async function setUpstream(cwd: string, body: Body) {
  const name = await localBranch(cwd, body);
  if (!text(body, 'upstream')) return guardedGit(cwd, ['branch', '--unset-upstream', name]);
  const upstream = arg(body, 'upstream', 'remote branch');
  if (!(await exists(cwd, `refs/remotes/${upstream}`))) throw new Error(`No remote branch ${upstream}`);
  return guardedGit(cwd, ['branch', `--set-upstream-to=${upstream}`, name]);
}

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
  pull: (cwd, body) => unblocked('pull', pulling(cwd, body, ['--ff-only'])),
  'pull-rebase': (cwd) => rebasing(cwd, ['pull', '--rebase'], 'Pull with rebase'),
  'pull-merge': (cwd, body) =>
    unblocked('pull', merging(cwd, pulling(cwd, body, ['--no-rebase', '--no-edit']), 'Pull with merge')),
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
    return merging(cwd, guardedGit(cwd, ['merge', ...mergeMode(body.mode), ref]), `Merging ${ref}`);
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
// The end of a merge puts back what its pull set aside.
ACTIONS['merge-continue'] = (cwd) => puttingBack(cwd, ['merge', '--continue'], { GIT_EDITOR: 'true' });
ACTIONS['merge-abort'] = (cwd) => puttingBack(cwd, ['merge', '--abort']);
// git rebase --continue prints why it stopped on stdout; the error alone says only "code 1".
ACTIONS['rebase-continue'] = (cwd) =>
  guardedGit(cwd, ['rebase', '--continue'], undefined, {
    GIT_EDITOR: 'true',
  }).catch(async (err) => {
    if ((await operation(cwd)) === 'rebase')
      throw new Error('Resolve the conflicts and stage the files, then continue');
    throw err;
  });
// Each of them commits what is staged.
for (const op of ['cherry-pick', 'revert', 'merge', 'rebase']) {
  const goOn = ACTIONS[`${op}-continue`];
  ACTIONS[`${op}-continue`] = async (cwd, body) => {
    await refuseMarks(cwd, body);
    return goOn(cwd, body);
  };
}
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
