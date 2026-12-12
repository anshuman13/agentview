import { quickAnswer } from '../../agent/quickAnswer.js';
import { git } from '../git.js';

const MAX_DIFF = 12_000;
const MAX_SUBJECT = 50;

export const commitPrompt = (diff: string, subjects: string) =>
  [
    `Write one git commit subject line for this diff: imperative mood, at most ${MAX_SUBJECT} characters, no trailing period, no body, no quotes, no markdown, no preamble.`,
    '',
    'Recent subjects in this repo, for style:',
    subjects.trim(),
    '',
    'Diff:',
    diff.slice(0, MAX_DIFF),
  ].join('\n');

export const subjectLine = (answer: string) =>
  (answer.split('\n').find((l) => l.trim()) ?? '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\.$/, '');

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

// The unstaged diff plus new-file patches for untracked files, until the prompt's diff limit is reached.
async function unstagedDiff(cwd: string) {
  let diff = await git(cwd, ['diff']);
  const untracked = (await git(cwd, ['ls-files', '-z', '--others', '--exclude-standard'])).split('\0').filter(Boolean);
  for (const file of untracked) {
    if (diff.length >= MAX_DIFF) break;
    diff += await git(cwd, ['diff', '--no-index', '--', '/dev/null', file], [0, 1]);
  }
  return diff;
}

// A subject line for the staged diff, or the unstaged one (untracked files included) when nothing is staged. Amending
// describes HEAD's change plus the staged one (against the empty tree for the root commit) and leaves HEAD out of the
// style subjects.
export async function commitMessage(cwd: string, amend = false, ask = quickAnswer) {
  const base = amend ? await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD~1']).catch(() => EMPTY_TREE) : '';
  const staged = await git(cwd, ['diff', '--cached', ...(base ? [base.trim()] : [])]);
  const diff = staged.trim() || amend ? staged : await unstagedDiff(cwd);
  if (!diff.trim()) throw new Error('Nothing to describe');
  const subjects = await git(cwd, ['log', '-10', ...(amend ? ['--skip=1'] : []), '--format=%s']).catch(() => '');
  const message = subjectLine(await ask(commitPrompt(diff, subjects), cwd));
  if (!message) throw new Error('No message came back');
  return { message };
}
