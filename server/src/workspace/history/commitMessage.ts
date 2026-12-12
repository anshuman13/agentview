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

// A subject line for the staged diff, or the unstaged one when nothing is staged.
export async function commitMessage(cwd: string, ask = quickAnswer) {
  const staged = await git(cwd, ['diff', '--cached']);
  const diff = staged.trim() ? staged : await git(cwd, ['diff']);
  if (!diff.trim()) throw new Error('Nothing to describe');
  const subjects = await git(cwd, ['log', '-10', '--format=%s']).catch(() => '');
  const message = subjectLine(await ask(commitPrompt(diff, subjects), cwd));
  if (!message) throw new Error('No message came back');
  return { message };
}
