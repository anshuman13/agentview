import path from 'node:path';
import { createWorktree } from './worktrees.js';
import { defaultBase, git } from './git.js';

export function branchSlug(text: string, now = new Date()) {
  const slug =
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(' ')
      .slice(0, 4)
      .join('-') || 'job';
  return `${slug}-${now.toISOString().slice(5, 16).replace(/\D/g, '')}`;
}

// A Paseo worktree, or a plain git one in a hidden folder next to the repo when Paseo cannot make it. It starts at the
// default branch, or at `from`.
export async function makeWorktree(repo: string, branch: string, from?: string) {
  try {
    return { dir: await createWorktree(repo, branch, from), branch, paseo: true };
  } catch (err) {
    if (!/paseo is not (installed|running)|not a Paseo project/.test(String(err))) throw err;
    const dir = path.join(path.dirname(repo), '.tries', `${path.basename(repo)}-${branch.split('/').pop()}`);
    const base = from ?? (await newestBase(repo));
    await git(repo, ['worktree', 'add', '--no-track', '-b', branch, dir, base]);
    return { dir, branch, paseo: false };
  }
}

// The remote's default branch, or the local one when it has everything the remote has and commits not pushed yet.
async function newestBase(repo: string) {
  const base = await defaultBase(repo, undefined, 'HEAD');
  const local = base.replace(/^origin\//, '');
  if (local === base) return base;
  const ahead = await git(repo, ['merge-base', '--is-ancestor', base, `refs/heads/${local}`]).then(
    () => true,
    () => false,
  );
  return ahead ? local : base;
}
