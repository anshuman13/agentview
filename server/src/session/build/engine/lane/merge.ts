import { errText } from '../../../../../../shared/util.js';
import { safeGit } from '../../../../workspace/git.js';

// Merges are made in git's own store, and the checkout only ever moves forward to one. git refuses that when
// an uncommitted file is in the way, so your changes there are never touched.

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

// Makes the merge of `tip` with `head`, which moves nothing yet, or gives the files in conflict.
export async function makeMerge(cwd: string, task: number, head: string, tip: string) {
  if (await contains(cwd, tip, head)) return { commit: tip };
  if (await contains(cwd, head, tip)) return { commit: head };
  const args = ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', head, tip];
  const [tree, ...files] = (await safeGit(cwd, args, [0, 1])).split('\0').filter(Boolean);
  if (files.length) return { files };
  return { commit: await line(cwd, 'commit-tree', tree, '-p', head, '-p', tip, '-m', `Merge task ${task}`) };
}

// Makes one commit after `head` without what `commits` changed, which moves nothing yet, or gives the files in conflict.
// commits: newest first. Those that are not on the branch, or are out of it already, change nothing.
export async function makeRemoval(cwd: string, head: string, commits: string[], name: string) {
  const treeOf = (commit: string) => line(cwd, 'rev-parse', `${commit}^{tree}`);
  const commitTree = (tree: string, parent: string) =>
    line(cwd, 'commit-tree', tree, '-p', parent, '-m', `Remove ${name}`);
  const start = await treeOf(head);
  let tree = start;
  for (const c of commits) {
    if (!(await contains(cwd, head, c))) continue;
    const args = ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', `--merge-base=${c}`];
    const at = await commitTree(tree, head);
    const [next, ...files] = (await safeGit(cwd, [...args, at, `${c}^`], [0, 1])).split('\0').filter(Boolean);
    if (files.length) return { files };
    tree = next;
  }
  return { commit: tree === start ? head : await commitTree(tree, head) };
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
