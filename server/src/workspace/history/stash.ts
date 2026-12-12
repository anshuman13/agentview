import { git } from '../git.js';
import { type Body, exists, newRefName, text } from './actionArgs.js';
import { guardedGit } from './guard.js';

const STASH = /^stash@\{\d+\}$/;

function stashRef(body: Body) {
  const ref = text(body, 'ref');
  if (!STASH.test(ref)) throw new Error('ref must be stash@{n}');
  return ref;
}

// Stash the working tree (all of it, or only `paths`), with untracked files when `untracked` is set,
// or only the staged changes when `staged` is set.
function stashPush(cwd: string, body: Body) {
  const message = text(body, 'message');
  if (body.staged && body.untracked) throw new Error('staged and untracked cannot be stashed together');
  const paths = Array.isArray(body.paths)
    ? body.paths.filter((p): p is string => typeof p === 'string' && p !== '')
    : [];
  return guardedGit(cwd, [
    'stash',
    'push',
    ...(message ? ['-m', message] : []),
    ...(body.untracked ? ['-u'] : []),
    ...(body.staged ? ['--staged'] : []),
    ...(paths.length ? ['--', ...paths] : []),
  ]);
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

// Give a stash a new message: drop it, then store its commit again, which lists it as stash@{0}.
async function stashRename(cwd: string, body: Body) {
  const ref = stashRef(body);
  const message = text(body, 'message').trim();
  if (!message) throw new Error('Give the stash a message');
  const sha = (await git(cwd, ['rev-parse', ref])).trim();
  await guardedGit(cwd, ['stash', 'drop', ref]);
  return guardedGit(cwd, ['stash', 'store', '-m', message, sha]);
}

// Take one file back from a stash, staged; an untracked file kept by `stash push -u` sits in its third parent.
async function stashFile(cwd: string, body: Body) {
  const ref = stashRef(body);
  const file = text(body, 'path');
  if (!file) throw new Error('Pick a file');
  const from = (await exists(cwd, `${ref}:${file}`)) ? ref : (await exists(cwd, `${ref}^3:${file}`)) ? `${ref}^3` : '';
  if (!from) throw new Error(`${file} is not in ${ref}`);
  return guardedGit(cwd, ['checkout', from, '--', file]);
}

export const STASH_ACTIONS: Record<string, (cwd: string, body: Body) => Promise<unknown>> = {
  'stash-push': stashPush,
  'stash-apply': (cwd, body) => stashRestore(cwd, body, 'apply'),
  'stash-pop': (cwd, body) => stashRestore(cwd, body, 'pop'),
  'stash-drop': (cwd, body) => guardedGit(cwd, ['stash', 'drop', stashRef(body)]),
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
