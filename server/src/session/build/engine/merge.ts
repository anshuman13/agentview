import { errText } from '../../../../../shared/util.js';
import { safeGit } from '../../../workspace/git.js';

// Merges are made in git's own store, and the checkout only ever moves forward to one, or back from it. git refuses
// both when an uncommitted file is in the way, so your changes there are never touched.

// The merge of a task on the build's branch: the commit before it and the merge itself.
export type Merged = { task: number; before: string; after: string; passed?: true };

const line = (cwd: string, ...args: string[]) => safeGit(cwd, args).then((out) => out.trim());
const works = (cwd: string, ...args: string[]) =>
  safeGit(cwd, args).then(
    () => true,
    () => false,
  );

export const commitOf = (cwd: string, ref: string) => line(cwd, 'rev-parse', '--verify', '-q', `${ref}^{commit}`);
export const contains = (cwd: string, ref: string, commit: string) =>
  works(cwd, 'merge-base', '--is-ancestor', commit, ref);
// Empty when no branch is checked out.
export const branchOf = (cwd: string) => line(cwd, 'symbolic-ref', '-q', '--short', 'HEAD').catch(() => '');

// The tree of a merge, or the files in conflict.
async function mergeTree(cwd: string, ours: string, theirs: string, base?: string) {
  const args = ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages'];
  const out = await safeGit(cwd, [...args, ...(base ? [`--merge-base=${base}`] : []), ours, theirs], [0, 1]);
  const [tree, ...files] = out.split('\0').filter(Boolean);
  return { tree, files };
}

const commitTree = (cwd: string, tree: string, message: string, ...parents: string[]) =>
  line(cwd, 'commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', message);

// Makes the merge of `tip` with `head`, which moves nothing yet, or gives the files in conflict and the commit `onto` which
// the task can solve them. undone: the commit that took this task's earlier merge
// out again. git counts those commits as merged, so their changes are put back first.
export async function makeMerge(cwd: string, task: number, head: string, tip: string, undone?: string) {
  let from = head;
  if (undone && (await contains(cwd, head, undone))) {
    const back = await mergeTree(cwd, head, `${undone}^`, undone);
    if (back.files.length) throw new Error(`Newer commits changed the same files: ${back.files.join(', ')}`);
    from = await commitTree(cwd, back.tree, `Put task ${task} back`, head);
  } else if (await contains(cwd, tip, head)) return { commit: tip };
  if (await contains(cwd, from, tip)) return { commit: from };
  const { tree, files } = await mergeTree(cwd, from, tip);
  return files.length
    ? { files, onto: from }
    : { commit: await commitTree(cwd, tree, `Merge task ${task}`, from, tip) };
}

// Moves the checkout forward. Not --autostash, which would put your changes away, and an ignored file is kept too.
export const moveTo = (cwd: string, commit: string) =>
  safeGit(cwd, ['merge', '-q', '--ff-only', '--no-autostash', '--no-overwrite-ignore', commit]);

// Why git would not move the checkout, with the files it names.
export function inTheWay(err: unknown) {
  const text = errText(err);
  const files = [...text.matchAll(/^\t(.+)$/gm)].map((m) => m[1]);
  if (!files.length) return text.split('\n').slice(0, 3).join(' ');
  return `your uncommitted changes in ${files.slice(0, 5).join(', ')}${files.length > 5 ? ' and more' : ''} are in the way`;
}

// The same for a branch that the folder is no longer on.
async function moveBack(cwd: string, branch: string, m: Merged) {
  const tip = await commitOf(cwd, `refs/heads/${branch}`).catch(() => '');
  if (!tip || !(await contains(cwd, tip, m.after))) return;
  if (tip !== m.after) throw new Error(`The folder is no longer on ${branch}, which has newer commits`);
  await safeGit(cwd, ['branch', '-q', '--no-track', '-f', branch, m.before]);
}

// Takes a merge out of the build's branch again. With commits on top of it that is a commit that undoes it, given back as
// undone. Throws when it cannot.
export async function takeOut(cwd: string, branch: string | undefined, m: Merged): Promise<{ undone?: string }> {
  const now = await branchOf(cwd);
  if (branch !== undefined && now !== branch) {
    if (branch) await moveBack(cwd, branch, m);
    return {};
  }
  const head = await commitOf(cwd, 'HEAD');
  if (head === m.after) {
    await safeGit(cwd, [
      'checkout',
      '-q',
      '--no-overwrite-ignore',
      ...(now ? ['--no-track', '-B', now] : ['--detach']),
      m.before,
    ]);
    return {};
  }
  if (await contains(cwd, head, m.after)) {
    const { tree, files } = await mergeTree(cwd, head, m.before, m.after);
    if (files.length) throw new Error(`Newer commits changed the same files: ${files.join(', ')}`);
    const undone = await commitTree(cwd, tree, `Take out task ${m.task}`, head);
    await moveTo(cwd, undone);
    return { undone };
  }
  // The branch may have been rebased since, and then has the task's commits under other names.
  const picked = await line(cwd, 'cherry', 'HEAD', m.after, m.before);
  if (/^- /m.test(picked)) throw new Rewritten('The branch was rewritten since the merge');
  return {};
}

export class Rewritten extends Error {}
