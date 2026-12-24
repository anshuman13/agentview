import type { TaskCommit } from '../../../../shared/protocol.js';
import { safeGit } from '../../workspace/git.js';

export const MAX_COMMITS = 20;

const MAX_FILES = 20;

const FORMAT = '--format=%h%x09%s';

const parse = (out: string): TaskCommit[] =>
  out
    .split('\n')
    .filter(Boolean)
    .map((l) => ({ hash: l.slice(0, l.indexOf('\t')), subject: l.slice(l.indexOf('\t') + 1) }));

// Empty outside a git repo or before its first commit: such a build is never asked for commits.
export const headOf = (cwd: string) =>
  safeGit(cwd, ['rev-parse', '--verify', 'HEAD']).then(
    (out) => out.trim(),
    () => '',
  );

export const since = (cwd: string, head: string) =>
  safeGit(cwd, ['log', '--no-merges', `-${MAX_COMMITS}`, '--reverse', FORMAT, `${head}..HEAD`]).then(parse, () => []);

// Without the optional lock, which would make another git command there fail.
export async function uncommitted(cwd: string) {
  const out = await safeGit(cwd, ['--no-optional-locks', 'status', '--porcelain']).catch(() => '');
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => l.slice(3))
    .slice(0, MAX_FILES);
}

const HASH = /\b[0-9a-f]{7,40}\b/g;

// The commits a text names.
export async function commitsIn(cwd: string, text: string) {
  const hashes = [...new Set(text.match(HASH) ?? [])].slice(0, MAX_COMMITS);
  const found = await Promise.all(
    hashes.map((h) => safeGit(cwd, ['log', '-1', FORMAT, h, '--']).then(parse, () => [] as TaskCommit[])),
  );
  return found.flat();
}
