import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { git } from '../git.js';
import { execText } from '../../execText.js';
import { safeResolve } from '../paths.js';
import { type Body, text } from './actionArgs.js';
import { guardedGit } from './guard.js';
import { LITERAL } from './gitExec.js';

const MARKER = /^(<{7}|={7}|>{7}|\|{7})/;
const unmarked = (s: string) => s.split('\n').filter((l) => !MARKER.test(l));

// Git's own test for a binary file.
const isBinary = (file: string) => readFileSync(file).subarray(0, 8000).includes(0);

// Merge-file exits with the number of conflicts, and fails on a binary file.
const mergeBlobs = (cwd: string, style: string, [base, ours, theirs]: string[]) =>
  execText(
    'git',
    ['merge-file', '-p', ...(style === 'diff3' || style === 'zdiff3' ? [`--${style}`] : []), ours, base, theirs],
    { cwd, ok: Array.from({ length: 127 }, (_, i) => i + 1) },
  ).catch(() => null);

// A text file that cannot be compared counts as edited, so that the app asks.
async function editedConflict(cwd: string, file: string, stages: string[]) {
  if (!['1', '2', '3'].every((s) => stages.includes(s)) || !existsSync(path.join(cwd, file))) return false;
  const style = (await git(cwd, ['config', 'merge.conflictStyle']).catch(() => '')).trim();
  // Git writes these in the repository's root, also when it runs in a subfolder. A dot stands for a missing one.
  const root = (await git(cwd, ['rev-parse', '--show-toplevel'])).replace(/\n$/, '');
  const temp = await git(cwd, ['checkout-index', '--temp', '--stage=all', '--', file]).catch(() => '');
  const blobs = temp
    .split('\t')[0]
    .split(' ')
    .filter((n) => n && n !== '.')
    .map((n) => path.join(root, n));
  try {
    const merged = blobs.length === 3 ? await mergeBlobs(cwd, style, blobs) : null;
    if (merged === null) return !(blobs.length ? blobs : [path.join(cwd, file)]).some(isBinary);
    const work = readFileSync(path.join(cwd, file), 'utf8');
    return unmarked(merged).join('\n') !== unmarked(work).join('\n');
  } finally {
    for (const b of blobs) rmSync(b, { force: true });
  }
}

async function resolveFile(cwd: string, body: Body) {
  const side = text(body, 'side');
  if (side !== 'ours' && side !== 'theirs') throw new Error('side must be ours or theirs');
  const file = path.relative(cwd, safeResolve(cwd, text(body, 'path')));
  if (!file) throw new Error('Pick a file');
  const stages = (await git(cwd, ['ls-files', '-u', '--', file], [0], LITERAL))
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(/\s/)[2]);
  if (!stages.length) throw new Error(`${file} has no conflicts`);
  if (!body.force && (await editedConflict(cwd, file, stages)))
    throw new Error(`${file} has edits beyond the conflict markers`);
  const run = (args: string[]) => guardedGit(cwd, args, undefined, LITERAL);
  if (!stages.includes(side === 'ours' ? '2' : '3')) return run(['rm', '-q', '--', file]);
  await run(['checkout', `--${side}`, '--', file]);
  return run(['add', '--', file]);
}

export const CONFLICT_ACTIONS: Record<string, (cwd: string, body: Body) => Promise<unknown>> = {
  'resolve-file': resolveFile,
};
