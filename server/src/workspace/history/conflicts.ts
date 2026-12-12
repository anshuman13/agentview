import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { git } from '../git.js';
import { execText } from '../../execText.js';
import { safeResolve } from '../paths.js';
import { type Body, text } from './actionArgs.js';
import { guardedGit } from './guard.js';

const MARKER = /^(<{7}|={7}|>{7}|\|{7})/;
const unmarked = (s: string) => s.split('\n').filter((l) => !MARKER.test(l));

// Whether the working file differs from git's conflicted merge of its three stages, marker lines aside.
async function editedConflict(cwd: string, file: string, stages: string[]) {
  if (!['1', '2', '3'].every((s) => stages.includes(s)) || !existsSync(path.join(cwd, file))) return false;
  const style = (await git(cwd, ['config', 'merge.conflictStyle']).catch(() => '')).trim();
  const blobs = await Promise.all(
    ['2', '1', '3'].map(async (s) =>
      path.join(cwd, (await git(cwd, ['checkout-index', '--temp', `--stage=${s}`, '--', file])).split('\t')[0]),
    ),
  );
  try {
    // merge-file exits with the number of conflicts; a binary file fails and counts as unedited.
    const merged = await execText(
      'git',
      ['merge-file', '-p', ...(style === 'diff3' || style === 'zdiff3' ? [`--${style}`] : []), ...blobs],
      { cwd, ok: Array.from({ length: 127 }, (_, i) => i + 1) },
    ).catch(() => null);
    if (merged === null) return false;
    const work = readFileSync(path.join(cwd, file), 'utf8');
    return unmarked(merged).join('\n') !== unmarked(work).join('\n');
  } finally {
    for (const b of blobs) rmSync(b, { force: true });
  }
}

// Take a conflicted file whole from one side and stage it; a side that deleted the file deletes it.
async function resolveFile(cwd: string, body: Body) {
  const side = text(body, 'side');
  if (side !== 'ours' && side !== 'theirs') throw new Error('side must be ours or theirs');
  const file = path.relative(cwd, safeResolve(cwd, text(body, 'path')));
  if (!file) throw new Error('Pick a file');
  const stages = (await git(cwd, ['ls-files', '-u', '--', file]))
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(/\s/)[2]);
  if (!stages.length) throw new Error(`${file} has no conflicts`);
  if (!body.force && (await editedConflict(cwd, file, stages)))
    throw new Error(`${file} has edits beyond the conflict markers`);
  if (!stages.includes(side === 'ours' ? '2' : '3')) return guardedGit(cwd, ['rm', '-q', '--', file]);
  await guardedGit(cwd, ['checkout', `--${side}`, '--', file]);
  return guardedGit(cwd, ['add', '--', file]);
}

export const CONFLICT_ACTIONS: Record<string, (cwd: string, body: Body) => Promise<unknown>> = {
  'resolve-file': resolveFile,
};
