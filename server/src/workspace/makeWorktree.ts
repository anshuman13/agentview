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

// A Paseo worktree, or a plain git one in a hidden folder next to the repo when Paseo cannot make it.
export async function makeWorktree(repo: string, branch: string) {
  try {
    return { dir: await createWorktree(repo, branch), paseo: true };
  } catch (err) {
    if (!/not installed|not a Paseo project/.test(String(err))) throw err;
    const dir = path.join(path.dirname(repo), '.tries', `${path.basename(repo)}-${branch.split('/').pop()}`);
    const base = await defaultBase(repo, undefined, 'HEAD');
    await git(repo, ['worktree', 'add', '-b', branch, dir, base]);
    return { dir, paseo: false };
  }
}
