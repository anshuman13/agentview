import { realpathSync } from 'node:fs';
import path from 'node:path';
import { log } from '../log.js';
import { git, mainCheckout } from '../workspace/git.js';
import { branchSlug, makeWorktree } from '../workspace/makeWorktree.js';
import { readyTree } from '../workspace/readyTree.js';

// A new worktree with the pull request's newest commit on a branch of its own, so no other folder changes its branch.
export async function pullFolder(cwd: string, number: number) {
  const repo = await mainCheckout(cwd);
  const ref = `refs/mekk/pull/${number}`;
  await git(repo, ['fetch', '-q', 'origin', `+refs/pull/${number}/head:${ref}`]);
  const commit = (await git(repo, ['rev-parse', ref])).trim();
  const made = await makeWorktree(repo, `chat/${branchSlug(`pull ${number}`)}`, commit);
  const dir = realpathSync(made.dir);
  await readyTree(repo, dir, made.paseo).catch((err) => log('worktree', `could not set up ${path.basename(dir)}`, err));
  return dir;
}
