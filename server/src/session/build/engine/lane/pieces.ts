import { readFile } from 'node:fs/promises';
import { taskTexts } from '../../../../../../shared/build/taskPart.js';
import { safeGit } from '../../../../workspace/git.js';
import { LITERAL } from '../../../../workspace/history/gitExec.js';
import { guardedGit } from '../../../../workspace/history/guard.js';
import { looseIn } from '../../../../workspace/worktrees.js';
import { specFile } from '../brief.js';
import { runCheck } from './check.js';
import type { EngineBuild } from '../runner.js';
import { folderOf, treeOf } from './trees.js';

// A piece is a subtask, or a whole task without any. Its agent only says that it is finished: the build checks what the
// task changed, commits it and hands over the next piece.
type Piece = { place: number; name: string };

// The first line of a commit has room for this much.
const MAX_SUBJECT = 50;

// The subtasks of a task that are not done, in their order.
export async function piecesLeft(b: EngineBuild, n: number): Promise<Piece[]> {
  const spec = await readFile(specFile(b), 'utf8').catch(() => '');
  const { ticked = [] } = b.build.tasks[n - 1];
  const all = taskTexts(spec)[n - 1]?.subtasks ?? [];
  return all.map(({ name }, i) => ({ place: i + 1, name })).filter((p) => !ticked.includes(p.place));
}

export const pieceText = (p: Piece) => `subtask ${p.place}, "${p.name}"`;

// Everything that is not committed in a folder, a renamed file under both names.
export async function changedIn(cwd: string) {
  const list = (args: string[]) => safeGit(cwd, args).then((out) => out.split('\0').filter(Boolean));
  const [tracked, added] = await Promise.all([
    list(['diff', '--name-only', '--no-renames', '--no-relative', '-z', 'HEAD']),
    list(['ls-files', '--others', '--exclude-standard', '--full-name', '-z', ':/']),
  ]);
  return { tracked, added };
}

// What the task has not committed. In the build's own folder that leaves out what was changed there before it began, and
// for a task from before that was kept it is not known.
export async function looseOf(b: EngineBuild, n: number) {
  if (!b.bases[n]) return [];
  const { tracked, added } = await changedIn(folderOf(b, n));
  const tree = treeOf(b, n);
  if (tree) {
    // Files that Mekk copied in are not the task's.
    const { files } = await looseIn(tree.dir);
    return [...tracked, ...added.filter((f) => files.includes(f))];
  }
  const before = b.dirty?.[n];
  return before ? [...tracked, ...added].filter((f) => !before.includes(f)) : [];
}

export function subjectOf(name: string) {
  const [line] = name.trim().split('\n');
  if (line.length <= MAX_SUBJECT) return line.replace(/\.$/, '');
  return line
    .slice(0, MAX_SUBJECT + 1)
    .replace(/\s+\S*$/, '')
    .slice(0, MAX_SUBJECT)
    .replace(/[\s.,:;]+$/, '');
}

// Commits these files and nothing else that lies there, with the project's own hooks.
async function commit(cwd: string, files: string[], subject: string) {
  const root = (await safeGit(cwd, ['rev-parse', '--show-toplevel'])).trim();
  const merging = await safeGit(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).then(
    () => true,
    () => false,
  );
  await safeGit(root, ['update-index', '--add', '--remove', '--', ...files]);
  // git takes no file names while a merge is open.
  await guardedGit(root, ['commit', '-q', '-m', subject, ...(merging ? [] : ['--', ...files])], undefined, LITERAL);
}

// Runs the approved check on what the task changed and commits it. Returns what is wrong, or null, also when it was cut.
export async function provePiece(b: EngineBuild, n: number, name: string, ms: number, cut: AbortSignal) {
  const { command } = b.build.check;
  const cwd = folderOf(b, n);
  // What came before was checked with the piece it belongs to.
  const base = b.proved?.[n] ?? b.bases[n];
  if (command && base) {
    // A check that knows the variable looks only at what changed since that commit.
    const ran = await runCheck(`export MEKK_SINCE=${base}\n${command}`, cwd, ms, cut);
    if (!ran) return null;
    if (!ran.ok) return `\`${command}\` ${ran.why}\n${ran.out}`.trim();
  }
  const files = await looseOf(b, n);
  if (cut.aborted || !files.length) return null;
  await commit(cwd, files, subjectOf(name));
  return null;
}
