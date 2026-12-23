import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from '../git.js';
import { type Body, exists, newRefName, text } from './actionArgs.js';
import { guardedGit, refuseDenied } from './guard.js';
import { LITERAL } from './gitExec.js';

const STASH = /^stash@\{\d+\}$/;

function stashRef(body: Body) {
  const ref = text(body, 'ref');
  if (!STASH.test(ref)) throw new Error('ref must be stash@{n}');
  return ref;
}

function stashPush(cwd: string, body: Body) {
  const message = text(body, 'message');
  if (body.staged && body.untracked) throw new Error('staged and untracked cannot be stashed together');
  const paths = Array.isArray(body.paths)
    ? body.paths.filter((p): p is string => typeof p === 'string' && p !== '')
    : [];
  const args = [
    'stash',
    'push',
    ...(message ? ['-m', message] : []),
    ...(body.untracked ? ['-u'] : []),
    ...(body.staged ? ['--staged'] : []),
  ];
  return paths.length ? guardedGit(cwd, [...args, '--', ...paths], undefined, LITERAL) : guardedGit(cwd, args);
}

// A stash apply or pop that conflicts exits non-zero and keeps the stash; the unmerged paths say why.
async function stashRestore(cwd: string, body: Body, verb: 'apply' | 'pop') {
  const ref = stashRef(body);
  try {
    return await guardedGit(cwd, ['stash', verb, ref]);
  } catch (err) {
    const unmerged = await git(cwd, ['diff', '--name-only', '--diff-filter=U']).catch(() => '');
    if (unmerged.trim()) throw new Error(`Applying ${ref} stopped on conflicts; the stash is kept`);
    throw err;
  }
}

async function stashRename(cwd: string, body: Body) {
  const ref = stashRef(body);
  const message = text(body, 'message').trim();
  if (!message) throw new Error('Give the stash a message');
  const sha = (await git(cwd, ['rev-parse', ref])).trim();
  await guardedGit(cwd, ['stash', 'drop', ref]);
  return guardedGit(cwd, ['stash', 'store', '-m', message, sha]);
}

async function stashFile(cwd: string, body: Body) {
  const ref = stashRef(body);
  const file = text(body, 'path');
  if (!file) throw new Error('Pick a file');
  const from = (await exists(cwd, `${ref}:./${file}`))
    ? ref
    : (await exists(cwd, `${ref}^3:./${file}`))
      ? `${ref}^3`
      : '';
  if (!from) throw new Error(`${file} is not in ${ref}`);
  return guardedGit(cwd, ['checkout', from, '--', file], undefined, LITERAL);
}

const GONE = 'That copy is no longer in the stash';
const BUSY = 'Another git command is using the stash. Try again';

// Drops the entry with this hash, wherever it stands by now. `git stash drop` only takes a number, and worktrees share the
// stash, so another git could move the entries between reading the number and dropping it. This holds git's own lock on
// the stash from the check until the entry is out: every push and drop needs that lock.
async function dropHash(cwd: string, hash: string) {
  if (!/^[0-9a-f]{40,64}$/.test(hash)) throw new Error('hash must be a full commit hash');
  await refuseDenied(cwd, ['stash', 'drop', hash]);
  const list = (await git(cwd, ['stash', 'list', '--format=%H'])).split('\n').filter(Boolean);
  if (!list.includes(hash)) throw new Error(GONE);
  // The last one takes the ref with it, which git only does while the ref still has this hash.
  if (list.length === 1) return guardedGit(cwd, ['update-ref', '-d', 'refs/stash', hash]);
  const paths = await git(cwd, ['rev-parse', '--git-path', 'refs/stash', '--git-path', 'logs/refs/stash']);
  const [ref, log] = paths.split('\n').map((p) => path.resolve(cwd, p));
  const lock = `${ref}.lock`;
  try {
    writeFileSync(lock, '', { flag: 'wx' });
  } catch {
    throw new Error(BUSY);
  }
  try {
    takeOut(hash, log, lock);
    renameSync(lock, ref);
  } catch (err) {
    rmSync(lock, { force: true });
    throw err;
  }
}

// Writes the stash's log without the entry, as `git reflog delete --rewrite` does, and the new top entry into `lock`. A
// line is `<hash before> <hash> <who and when>\t<message>`, oldest first. latin1 keeps every byte as it is.
function takeOut(hash: string, log: string, lock: string) {
  const lines = readFileSync(log, 'latin1').split('\n').filter(Boolean);
  const at = lines.map((l) => l.split(' ')[1]).lastIndexOf(hash);
  if (at < 0) throw new Error(GONE);
  if (lines.length === 1) throw new Error(BUSY);
  const [before] = lines[at].split(' ');
  if (at + 1 < lines.length) lines[at + 1] = before + lines[at + 1].slice(before.length);
  lines.splice(at, 1);
  writeFileSync(lock, `${lines[lines.length - 1].split(' ')[1]}\n`);
  writeFileSync(`${log}.lock`, `${lines.join('\n')}\n`, { encoding: 'latin1', flag: 'wx' });
  renameSync(`${log}.lock`, log);
}

export const STASH_ACTIONS: Record<string, (cwd: string, body: Body) => Promise<unknown>> = {
  'stash-push': stashPush,
  'stash-apply': (cwd, body) => stashRestore(cwd, body, 'apply'),
  'stash-pop': (cwd, body) => stashRestore(cwd, body, 'pop'),
  'stash-drop': (cwd, body) =>
    body.hash ? dropHash(cwd, text(body, 'hash')) : guardedGit(cwd, ['stash', 'drop', stashRef(body)]),
  'stash-file': stashFile,
  'stash-rename': stashRename,
  'stash-branch': async (cwd, body) => {
    const name = await newRefName(cwd, body, 'branch');
    const ref = stashRef(body);
    // git would create and switch to the branch, then fail to restore the stash over local changes.
    if ((await git(cwd, ['status', '--porcelain', '--untracked-files=no'])).trim())
      throw new Error('Commit or stash your changes first');
    return guardedGit(cwd, ['stash', 'branch', name, ref]);
  },
};
