import path from 'node:path';
import { createWorktree, removeRunWorktree, worktreeBase } from './worktrees.js';
import { defaultBase, git, mainCheckout } from './git.js';

export const TRIES_USAGE = 'Usage: /tries <2-4> <prompt>, starts the prompt in that many new worktrees';

// /tries 3 <prompt> runs the same prompt in 3 new worktrees, so the best attempt can be kept.
export function parseTries(text: string): { n: number; prompt: string } | 'usage' | null {
  const m = /^\/tries\b([\s\S]*)$/.exec(text.trim());
  if (!m) return null;
  const t = /^\s+([2-4])\s+(\S[\s\S]*)$/.exec(m[1]);
  return t ? { n: Number(t[1]), prompt: t[2].trim() } : 'usage';
}

// The first words of a prompt or title and the time, to name a branch.
export function branchSlug(text: string, now = new Date()) {
  const slug =
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(' ')
      .slice(0, 4)
      .join('-') || 'try';
  return `${slug}-${now.toISOString().slice(5, 16).replace(/\D/g, '')}`;
}

export function triesBranches(prompt: string, n: number, now = new Date()) {
  const slug = branchSlug(prompt, now);
  return Array.from({ length: n }, (_, i) => `tries/${slug}-${i + 1}`);
}

// A new worktree on a new branch, made by Paseo. Without Paseo it is a plain git worktree in a hidden .tries folder next to the repo, which the repo list skips.
export async function makeWorktree(repo: string, branch: string, base?: string) {
  try {
    return { dir: await createWorktree(repo, branch, base), paseo: true };
  } catch (err) {
    if (!/not installed|not a Paseo project/.test(String(err))) throw err;
    const dir = path.join(path.dirname(repo), '.tries', `${path.basename(repo)}-${branch.split('/').pop()}`);
    const base = await defaultBase(repo, undefined, 'HEAD');
    await git(repo, ['worktree', 'add', '-b', branch, dir, base]);
    return { dir, paseo: false };
  }
}

export async function startTries(
  cwd: string,
  n: number,
  prompt: string,
  ask: (cwd: string, prompt: string) => Promise<string>,
) {
  const repo = await mainCheckout(cwd);
  const branches = triesBranches(prompt, n);
  const made: Array<{ dir: string; paseo: boolean; branch: string }> = [];
  // Without Paseo, createWorktree looks again and throws the error makeWorktree falls back on.
  const base = await worktreeBase(repo).catch(() => undefined);
  try {
    for (const branch of branches) made.push({ ...(await makeWorktree(repo, branch, base)), branch });
  } catch (err) {
    // The tries already made would be left with no chat; they go with the failed start.
    await Promise.all(
      made.map((m) =>
        removeRunWorktree({ repo, worktree: m.dir, branch: m.branch, paseo: m.paseo }).catch(() => {
          /* best effort: the start failure is what the caller hears about */
        }),
      ),
    );
    throw err;
  }
  const cwds = made.map((m) => m.dir);
  const ids = await Promise.all(cwds.map((c) => ask(c, prompt)));
  return ids.map((id, i) => ({ id, branch: branches[i] }));
}
