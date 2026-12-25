import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { WorktreeHolds } from '../../../shared/protocol.js';
import { plural } from '../../../shared/util.js';
import { mergedPrs, type MergedPr } from '../integrations/github.js';
import { defaultBase, safeGit } from './git.js';
import { SETTINGS } from './readyTree.js';

// What a worktree still holds that is nowhere else. Every check throws when git cannot answer, so an unknown worktree
// never counts as empty.

export const isCommit = (cwd: string, ref: string) =>
  safeGit(cwd, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]).then(
    () => true,
    () => false,
  );

export const sameFile = async (a: string, b: string) => {
  const [x, y] = await Promise.all([a, b].map((f) => readFile(f).catch(() => null)));
  return Boolean(x && y?.equals(x));
};

// The default branch, as the remote and this Mac have it.
async function mainRefs(dir: string) {
  const base = await defaultBase(dir, undefined, 'main');
  const refs = [...new Set([base, `refs/heads/${base.replace(/^origin\//, '')}`])];
  const there = await Promise.all(refs.map((r) => isCommit(dir, r)));
  return refs.filter((_, i) => there[i]);
}

const words = (out: string) =>
  out
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(' '));

export const onDefault = async (dir: string) =>
  !(await safeGit(dir, ['rev-list', '-n1', 'HEAD', '--not', ...(await mainRefs(dir))])).trim();

// A pull request that holds HEAD stays merged, so that answer is kept; any other is asked again after 10 minutes.
const lookups = new Map<string, { prs: MergedPr[]; at: number }>();
const ASK_AGAIN_MS = 10 * 60_000;

const inPr = (pr: MergedPr, hash: string) => pr.head === hash || pr.commits.includes(hash);

async function prsOf(dir: string, head: string) {
  const branch = (await safeGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (branch === 'HEAD') return [];
  const k = `${dir}\0${branch}`;
  const hit = lookups.get(k);
  if (hit && (Date.now() - hit.at < ASK_AGAIN_MS || hit.prs.some((p) => inPr(p, head)))) return hit.prs;
  // A failed lookup is asked again next time, not remembered as not merged.
  const prs = await mergedPrs(dir, branch).catch(() => null);
  if (!prs) return [];
  lookups.set(k, { prs, at: Date.now() });
  const oldest = lookups.keys().next().value;
  if (lookups.size > 500 && oldest !== undefined) lookups.delete(oldest);
  return prs;
}

const headOf = async (dir: string) => (await safeGit(dir, ['rev-parse', 'HEAD'])).trim();

// The merged pull request HEAD is part of. The name of the branch is not enough: a new branch can have an old one's name.
export async function mergedPr(dir: string) {
  const head = await headOf(dir);
  return (await prsOf(dir, head)).find((p) => inPr(p, head))?.number;
}

// The commits of HEAD that are neither on the default branch nor in a merged pull request. `after` is the merged pull
// request they were made on top of.
export async function unmerged(dir: string): Promise<{ left: string[]; after?: number }> {
  const mains = await mainRefs(dir);
  if (!(await safeGit(dir, ['rev-list', '-n1', 'HEAD', '--not', ...mains])).trim()) return { left: [] };
  const prs = await prsOf(dir, await headOf(dir));
  const heads = [];
  for (const { head } of prs) if (await isCommit(dir, head)) heads.push(head);
  const commits = words(await safeGit(dir, ['rev-list', '--parents', 'HEAD', '--not', ...mains, ...heads])).filter(
    ([hash]) => !prs.some((p) => inPr(p, hash)),
  );
  const after = prs.find((p) => commits.some(([, ...parents]) => parents.some((h) => inPr(p, h))))?.number;
  return { left: commits.map(([hash]) => hash), ...(after !== undefined && { after }) };
}

// The commits of HEAD no branch or tag has, as after work on a detached HEAD.
export const looseCommits = async (dir: string) =>
  words(await safeGit(dir, ['rev-list', 'HEAD', '--not', '--branches', '--remotes', '--tags'])).map(([hash]) => hash);

// The untracked settings, such as .env, that are not in `main` or differ there. git removes them with the folder.
export async function changedSettings(main: string, dir: string, env?: Record<string, string>) {
  const list = async (...args: string[]) =>
    (await safeGit(dir, ['ls-files', '-z', '--others', ...args], undefined, env)).split('\0').filter(Boolean);
  const [ignored, own] = await Promise.all([
    list('--ignored', '--exclude-standard', '--directory'),
    // The whole .claude folder may be ignored, and is then listed as one line.
    list('--', '.claude/settings.local.json'),
  ]);
  const changed: string[] = [];
  for (const f of new Set([...ignored.filter((p) => SETTINGS.test(p) && !p.endsWith('/')), ...own]))
    if (!(await sameFile(path.join(main, f), path.join(dir, f)))) changed.push(f);
  return changed;
}

// Everything a worktree still holds. It is safe to remove when this is empty.
export async function holdsOf(main: string, dir: string, open: boolean, files: number): Promise<WorktreeHolds> {
  const { left } = await unmerged(dir);
  const [here, loose, settings] = await Promise.all([
    left.length
      ? safeGit(dir, ['rev-list', 'HEAD', '--not', '--remotes', ...(await mainRefs(dir))]).then((o) => words(o).flat())
      : [],
    looseCommits(dir),
    changedSettings(main, dir),
  ]);
  const local = new Set(here);
  const only = left.filter((h) => local.has(h));
  const noBranch = only.filter((h) => loose.includes(h)).length;
  const commits = only.length - noBranch;
  return {
    ...(open && { inUse: true }),
    ...(files && { files }),
    ...(commits && { commits }),
    ...(noBranch && { noBranch }),
    ...(settings.length && { settings }),
  };
}

export const holdsNothing = (h: WorktreeHolds) => !Object.keys(h).length;

// Why a worktree stays, as a sentence.
export function holdsText(h: WorktreeHolds) {
  const parts = [
    h.files && `${plural(h.files, 'file')} not committed`,
    h.commits && `${plural(h.commits, 'commit')} only on this Mac`,
    h.noBranch && `${plural(h.noBranch, 'commit')} on no branch`,
    h.settings && `a changed ${h.settings.join(', ')}`,
  ].filter(Boolean);
  if (!parts.length) return 'This worktree is in use';
  return `This worktree still holds ${parts.join(', ')}`;
}
