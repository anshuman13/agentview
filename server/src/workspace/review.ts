import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { ChatRun } from '../../../shared/protocol.js';
import { openPr, prForBranch } from '../integrations/github.js';
import { defaultBase, reviewDiff, safeGit } from './git.js';

export class ReviewError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// The worktree's .git file is written by the agent, so it must still point at this repo's worktree entry for the branch before the server runs git there.
async function intact({ repo, worktree, branch }: ChatRun) {
  if (!repo || !worktree || !branch) return undefined;
  if (!(await lstat(worktree)).isDirectory()) return undefined;
  const dotgit = path.join(worktree, '.git');
  if (!(await lstat(dotgit)).isFile()) return undefined;
  const target = /^gitdir: (.+)$/m.exec(await readFile(dotgit, 'utf8'))?.[1].trim();
  if (!target) return undefined;
  const gitdir = await realpath(path.resolve(worktree, target));
  if (path.dirname(gitdir) !== (await realpath(path.join(repo, '.git', 'worktrees')))) return undefined;
  if ((await readFile(path.join(gitdir, 'gitdir'), 'utf8')).trim() !== path.join(await realpath(worktree), '.git'))
    return undefined;
  return (await readFile(path.join(gitdir, 'HEAD'), 'utf8')).trim() === `ref: refs/heads/${branch}`
    ? gitdir
    : undefined;
}

export async function runWorktree(run: ChatRun) {
  const gitDir = await intact(run).catch(() => undefined);
  // intact only finds a gitdir for a run with a worktree.
  const { worktree } = run;
  if (!gitDir || !worktree) throw new ReviewError(409, 'The worktree was changed');
  return { cwd: worktree, env: { GIT_DIR: gitDir, GIT_WORK_TREE: worktree } };
}

// A nested repository (listed as its own dir at any depth) would run its own config (filters) when git adds or inspects it.
async function refuseNested(git: (args: string[]) => Promise<string>, cwd: string) {
  const dirs = (await git(['ls-files', '-z', '--others', '--exclude-standard']))
    .split('\0')
    .filter((p) => p.endsWith('/'));
  const nested = await Promise.all(
    dirs.map((d) =>
      lstat(path.join(cwd, d, '.git')).then(
        () => true,
        () => false,
      ),
    ),
  );
  if (nested.includes(true)) throw new ReviewError(409, 'The worktree holds a nested repository');
}

const NAMED = 3;

async function refuseUnread(cwd: string, env: Record<string, string>) {
  const { hidden } = await reviewDiff(cwd, env);
  if (!hidden.length) return;
  const more = hidden.length > NAMED ? ` and ${hidden.length - NAMED} more` : '';
  throw new ReviewError(409, `Nothing was pushed. These can't be shown: ${hidden.slice(0, NAMED).join(', ')}${more}`);
}

const subjectOf = (run: ChatRun) => (run.rounds.at(-1)?.line || run.title).replace(/\s+/g, ' ').trim().slice(0, 72);

export async function approveRun(run: ChatRun) {
  const { cwd, env } = await runWorktree(run);
  const git = (args: string[]) => safeGit(cwd, args, undefined, env);
  // runWorktree has checked that the run has a repo and a branch.
  const { branch, repo } = run;
  if (!branch || !repo) throw new ReviewError(409, 'The worktree was changed');
  const subject = subjectOf(run);
  await refuseNested(git, cwd);
  await refuseUnread(cwd, env);
  if ((await git(['status', '--porcelain', '--ignore-submodules=all'])).trim()) {
    await git(['add', '-A']);
    await git(['commit', '--no-verify', '-q', '-m', subject]);
  }
  const head = (await git(['rev-parse', 'HEAD'])).trim();
  const remote = (await git(['ls-remote', 'origin', `refs/heads/${branch}`]).catch(() => '')).split('\t')[0];
  if (remote !== head) await git(['push', '-u', 'origin', `refs/heads/${branch}`]);
  const base = (await defaultBase(cwd, env)).replace(/^origin\//, '');
  return (
    (await prForBranch(repo, branch)) ??
    (await openPr(repo, branch, base, subject, `Opened from the scheduled job ${run.title}.`))
  );
}
