import { quickAnswer } from '../../agent/quickAnswer.js';
import { EMPTY_TREE, git } from '../git.js';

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

// The folder's own changes only: ls-files lists untracked files from cwd down.
async function unstagedDiff(cwd: string) {
  let diff = await git(cwd, ['diff', '--', '.']);
  const untracked = (await git(cwd, ['ls-files', '-z', '--others', '--exclude-standard'])).split('\0').filter(Boolean);
  for (const file of untracked) {
    if (diff.length >= MAX_DIFF) break;
    diff += await git(cwd, ['diff', '--no-index', '--', '/dev/null', file], [0, 1]);
  }
  return diff;
}

// A moved file counts where it went, as in git status.
async function stagedInFolder(cwd: string) {
  const [names, prefix] = await Promise.all([
    git(cwd, ['diff', '--cached', '-M', '--name-only', '-z', '--no-relative']),
    git(cwd, ['rev-parse', '--show-prefix']),
  ]);
  return names
    .split('\0')
    .filter(Boolean)
    .some((f) => f.startsWith(prefix.trim()));
}

// With nothing staged in the folder the apps stage all of it first, and what is staged outside goes along.
async function commitDiff(cwd: string) {
  const staged = await git(cwd, ['diff', '--cached', '--no-relative']);
  if (await stagedInFolder(cwd)) return staged;
  // The folder's part comes first, so the prompt's limit cuts the rest.
  return (await unstagedDiff(cwd)) + staged;
}

async function amendDiff(cwd: string) {
  const base = await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD~1']).catch(() => EMPTY_TREE);
  return git(cwd, ['diff', '--cached', base.trim()]);
}

export async function commitMessage(cwd: string, amend = false, ask = quickAnswer) {
  const diff = amend ? await amendDiff(cwd) : await commitDiff(cwd);
  if (!diff.trim()) throw new Error('Nothing to describe');
  const subjects = await git(cwd, ['log', '-10', ...(amend ? ['--skip=1'] : []), '--format=%s']).catch(() => '');
  const message = subjectLine(await ask(commitPrompt(diff, subjects), cwd));
  if (!message) throw new Error('No message came back');
  return { message };
}
