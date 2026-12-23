import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { specSlug } from '../../../../../shared/build/specTasks.js';
import { log } from '../../../log.js';
import { mainCheckout, safeGit } from '../../../workspace/git.js';
import { readyTree } from '../../../workspace/readyTree.js';
import { addTaskTree, taskTree, type TaskTree } from '../../../workspace/worktrees.js';
import { since } from '../commits.js';
import { commitOf, contains } from './merge.js';
import type { EngineBuild } from './runner.js';

// ready: it is set up, so an agent may have worked in it. undone: the commit that took its merge out of the branch.
export type Tree = TaskTree & { ready?: true; undone?: string };

export const treeOf = (b: EngineBuild, task: number) => b.trees?.[task];
export const folderOf = (b: EngineBuild, task: number) => treeOf(b, task)?.cwd ?? b.cwd;

const nameOf = (b: EngineBuild, task: number) => {
  const slug = specSlug(b.spec)
    .replace(/[^\w-]+/g, '-')
    .slice(0, 40);
  return `${slug}-${b.id.slice(0, 4)}-task-${task}`;
};

// Whether a task that starts now needs a worktree: with several at once, or while another one's work is still open in the
// build's own folder. One without a base has no git to make one with.
export const needsTree = (b: EngineBuild, task: number) =>
  b.build.atOnce > 1 ||
  b.build.tasks.some((t) => t.n !== task && t.step !== 'done' && b.bases[t.n] !== undefined && !treeOf(b, t.n));

export const newTree = (b: EngineBuild, task: number): Promise<Tree> => taskTree(b.cwd, nameOf(b, task));

export async function setUp(b: EngineBuild, tree: Tree, base: string) {
  if (existsSync(tree.dir)) {
    if (tree.ready) return;
    // Cut off while it was made, so nobody has worked in it.
    await safeGit(b.cwd, ['worktree', 'remove', '--force', tree.dir]);
  }
  await addTaskTree(b.cwd, tree, base);
  await readyTree(await mainCheckout(b.cwd), tree.dir).catch((err) =>
    log('build', `could not set up ${path.basename(tree.dir)}`, err),
  );
}

// The commit the build's branch had before a merge that is not checked yet, or else has now.
export async function checkedHead(b: () => EngineBuild) {
  const head = await commitOf(b().cwd, 'HEAD').catch(() => '');
  const { merged } = b();
  return merged && !merged.passed && head && (await contains(b().cwd, head, merged.after)) ? merged.before : head;
}

// The commit the build started from: what its first task was given.
export function baseOf(b: EngineBuild) {
  const started = b.build.tasks.filter((t) => t.tries.length);
  const first = started.sort((x, y) => x.tries[0].start - y.tries[0].start)[0];
  return first && b.bases[first.n];
}

// Every commit of a task so far. In the build's own folder the commits of other tasks stand between them, and in a
// worktree those it took in from the build's branch.
export async function commitsOf(b: EngineBuild, task: number) {
  const base = b.bases[task];
  if (!base) return null;
  const tree = treeOf(b, task);
  const old = b.build.tasks.find((t) => t.n === task)?.commits ?? [];
  if (!tree) {
    const others = new Set(b.build.tasks.filter((t) => t.n !== task).flatMap((t) => t.commits));
    return (await since(b.cwd, base)).map((c) => c.hash).filter((h) => !others.has(h));
  }
  const kept = [];
  for (const hash of old) if (await contains(tree.dir, 'HEAD', hash)) kept.push(hash);
  const from = await commitOf(b.cwd, 'HEAD');
  const own = new Set((await since(tree.dir, base)).map((c) => c.hash));
  const fresh = (await since(tree.dir, from)).map((c) => c.hash).filter((h) => own.has(h));
  return [...new Set([...kept, ...fresh])];
}

const PACKAGES = /"(dependencies|devDependencies|workspaces)"\s*:/;

// Whether the folder has a package.json whose packages are not installed.
export async function lacksPackages(tree: Tree) {
  for (const dir of new Set([tree.dir, tree.cwd])) {
    if (['node_modules', '.pnp.cjs'].some((n) => existsSync(path.join(dir, n)))) continue;
    if (PACKAGES.test(await readFile(path.join(dir, 'package.json'), 'utf8').catch(() => ''))) return true;
  }
  return false;
}
