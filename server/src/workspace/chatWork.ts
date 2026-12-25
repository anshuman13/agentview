import { existsSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { mergedPrTips } from '../integrations/github.js';
import { defaultBase, safeGit } from './git.js';
import { looseIn, removeTree } from './worktrees.js';

// The work a chat did apart from its project's own folder.
export type ChatWork = {
  repo: string;
  dir?: string;
  // Its earlier worktrees, whose branch can still be there.
  made?: string[];
  branches?: string[];
  // Other folders that may have taken its commits in, such as the one its build builds in.
  into?: string[];
};

const yes = (p: Promise<unknown>) =>
  p.then(
    () => true,
    () => false,
  );
const lines = (out: string) => out.split('\n').filter(Boolean);
const isCommit = (repo: string, ref: string) => yes(safeGit(repo, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]));
const headOf = async (dir: string) => (await safeGit(dir, ['rev-parse', 'HEAD'])).trim();

// Names Mekk gives, for a branch from before it was marked (markMade).
const NAMED = /^(chat\/(.+-\d{8}|kept-.+)|mekk\/.+-task-\d+)$/;

export const namedByMekk = (branch: string) => NAMED.test(branch);

// Which folder has each branch checked out.
async function checkedOut(repo: string) {
  const at = new Map<string, string>();
  let dir = '';
  for (const l of lines(await safeGit(repo, ['worktree', 'list', '--porcelain']))) {
    if (l.startsWith('worktree ')) dir = l.slice('worktree '.length);
    else if (l.startsWith('branch refs/heads/')) at.set(l.slice('branch refs/heads/'.length), dir);
  }
  return at;
}

// The branches Mekk made for this work, without one that is open in another folder.
async function branchesOf({ repo, dir, made = [], branches = [] }: ChatWork) {
  const at = await checkedOut(repo);
  const dirs = [...made, ...(dir ? [dir] : [])];
  const noted = lines(await safeGit(repo, ['config', '--get-regexp', '^branch\\..*\\.mekk$'], [0, 1])).flatMap((l) => {
    const [, name, of] = /^branch\.(.+)\.mekk (.*)$/.exec(l) ?? [];
    return name && dirs.includes(of) ? [name] : [];
  });
  const open = [...at].flatMap(([name, d]) => (d === dir && namedByMekk(name) ? [name] : []));
  const all = [...new Set([...branches, ...noted, ...open])].filter((b) => !at.has(b) || at.get(b) === dir);
  const there = await Promise.all(all.map((b) => isCommit(repo, `refs/heads/${b}`)));
  return all.filter((_, i) => there[i]);
}

async function basesOf(repo: string, into: string[]) {
  const remote = await defaultBase(repo, undefined, '');
  const own = remote ? [remote, `refs/heads/${remote.replace(/^origin\//, '')}`] : ['refs/heads/main', 'HEAD'];
  const heads = await Promise.all(into.filter((d) => existsSync(d)).map(headOf));
  const all = [...own, ...heads];
  const there = await Promise.all(all.map((b) => isCommit(repo, b)));
  return all.filter((_, i) => there[i]);
}

async function onOne(repo: string, ref: string, bases: string[]) {
  for (const base of bases) {
    if (await yes(safeGit(repo, ['merge-base', '--is-ancestor', ref, base]))) return true;
    // Picked there one by one. A merge commit is in no such list, so a branch with one is not known this way.
    const merges = (await safeGit(repo, ['rev-list', '--merges', '--count', `${base}..${ref}`])).trim();
    if (merges === '0' && !/^\+/m.test(await safeGit(repo, ['cherry', base, ref]))) return true;
  }
  return false;
}

async function prMerged(repo: string, branch: string, tip: string) {
  for (const at of await mergedPrTips(repo, branch).catch(() => []))
    if (at === tip || (await yes(safeGit(repo, ['merge-base', '--is-ancestor', tip, at])))) return true;
  return false;
}

// The commit of each branch, and the one that is checked out when that is on no branch of these: it can be yours.
async function tipsOf({ repo }: ChatWork, dir: string | undefined, branches: string[]) {
  const tips = await Promise.all(
    branches.map(async (name) => ({ name, tip: (await safeGit(repo, ['rev-parse', `refs/heads/${name}`])).trim() })),
  );
  if (!dir) return tips;
  const at = [...(await checkedOut(repo))].find(([, d]) => d === dir)?.[0] ?? '';
  return branches.includes(at) ? tips : [...tips, { name: at, tip: await headOf(dir) }];
}

// Whether something of it is only here: a file that is not committed, or a commit that is not merged. It is when git
// can't tell.
export async function isUnmerged(w: ChatWork) {
  try {
    const dir = w.dir && existsSync(w.dir) ? w.dir : undefined;
    if (!existsSync(w.repo)) return Boolean(dir);
    if (dir && (await looseIn(dir)).files.length) return true;
    const branches = await branchesOf(w);
    const bases = await basesOf(w.repo, w.into ?? []);
    for (const { name, tip } of await tipsOf(w, dir, branches))
      if (!(await onOne(w.repo, tip, bases)) && !(name && (await prMerged(w.repo, name, tip)))) return true;
    return false;
  } catch {
    return true;
  }
}

// Removes the worktree with all in it, and the branches Mekk made for it. Another branch in it stays.
export async function removeWork(w: ChatWork) {
  const { repo, dir } = w;
  if (!existsSync(repo)) {
    // Without its repo git can't remove it. The link to that repo tells that it is a worktree.
    if (dir && statSync(path.join(dir, '.git'), { throwIfNoEntry: false })?.isFile())
      await rm(dir, { recursive: true, force: true });
    return;
  }
  const branches = await branchesOf(w);
  if (dir && existsSync(dir)) await removeTree(repo, dir, true);
  else if (dir)
    await safeGit(repo, ['worktree', 'remove', '--force', dir]).catch(() => {
      /* git may have dropped its record already */
    });
  for (const b of branches) if (await isCommit(repo, `refs/heads/${b}`)) await safeGit(repo, ['branch', '-q', '-D', b]);
}
