import type { CoAuthor, CommitFile, GitCommitDetail, GitRevTree } from '../../../../shared/protocol.js';
import { safeGit } from '../git.js';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const HASH = /^[0-9a-f]{4,40}$/i;
// The `Co-authored-by:` trailer values of a commit, one per line, for `parseCoAuthors`.
export const CO_AUTHORS = '%(trailers:key=Co-authored-by,valueonly)';

// `Name <mail>` trailer values; a value without a mail keeps its name and an empty email.
export function parseCoAuthors(out: string): CoAuthor[] {
  return out
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => {
      const m = /^(.*?)\s*<([^>]*)>$/.exec(v);
      return m ? { name: m[1] || m[2], email: m[2] } : { name: v, email: '' };
    });
}

// `git diff-tree -z --name-status`: a status letter, then the path, or the old and new paths for a rename or copy.
function parseNames(names: string) {
  const files: CommitFile[] = [];
  const n = names.split('\0');
  for (let i = 0; i < n.length - 1; ) {
    const letter = n[i++][0];
    if (!letter) continue;
    const from = letter === 'R' || letter === 'C' ? n[i++] : undefined;
    files.push({ status: letter, ...(from !== undefined && { from }), path: n[i++], add: 0, del: 0 });
  }
  return files;
}

// `git diff-tree -z --name-status` and `--numstat` joined per file; a rename keeps its old path in `from`.
export function parseCommitFiles(names: string, numstat: string): CommitFile[] {
  const files = parseNames(names);
  const byPath = new Map(files.map((f) => [f.path, f]));
  const s = numstat.split('\0');
  let i = 0;
  while (i < s.length - 1) {
    const [add, del, file] = s[i++].split('\t');
    if (del === undefined) continue;
    // A rename has an empty path and its old and new paths as the next two fields.
    const target = byPath.get(file || s[i + 1]);
    if (!file) i += 2;
    if (!target) continue;
    target.add = Number(add) || 0;
    target.del = Number(del) || 0;
  }
  return files;
}

// A stash's untracked files live in its third parent, a root commit; an octopus merge's third parent has parents.
async function stashUntracked(cwd: string, parents: string[]): Promise<CommitFile[]> {
  const third = parents[2];
  if (parents.length !== 3 || (await safeGit(cwd, ['show', '-s', '--format=%P', third])).trim()) return [];
  const names = await safeGit(cwd, ['ls-tree', '-r', '-z', '--name-only', third]);
  return names
    .split('\0')
    .filter(Boolean)
    .map((path) => ({ status: '?', path, add: 0, del: 0 }));
}

// One commit's header and files against its first parent, a root commit against the empty tree; a stash adds its untracked files.
export async function commitDetail(cwd: string, query: URLSearchParams): Promise<GitCommitDetail> {
  const hash = query.get('hash') ?? '';
  if (!HASH.test(hash)) throw new Error('hash must be a commit hash');
  const head = await safeGit(cwd, [
    'show',
    '-s',
    `--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f${CO_AUTHORS}%x1f%B`,
    hash,
  ]);
  const [full, parents, author, email, at, co, ...message] = head.split('\x1f');
  const base = parents.split(' ')[0] || EMPTY_TREE;
  const all = parents.split(' ').filter(Boolean);
  const diff = ['diff-tree', '-r', '-M', '-z', '--no-ext-diff'];
  const [names, numstat, untracked] = await Promise.all([
    safeGit(cwd, [...diff, '--name-status', base, full]),
    safeGit(cwd, [...diff, '--numstat', base, full]),
    stashUntracked(cwd, all),
  ]);
  return {
    hash: full,
    parents: all,
    author,
    email,
    coAuthors: parseCoAuthors(co),
    at: Number(at) * 1000,
    message: message.join('\x1f').trim(),
    files: [...parseCommitFiles(names, numstat), ...untracked],
  };
}

const MAX_TREE = 5000;

// Every file in a commit's tree, for browsing the repository as it was at that commit.
export async function revTree(cwd: string, query: URLSearchParams): Promise<GitRevTree> {
  const rev = query.get('rev') ?? '';
  if (!HASH.test(rev)) throw new Error('rev must be a commit hash');
  const out = await safeGit(cwd, ['ls-tree', '-r', '-z', '--name-only', `${rev}^{commit}`]);
  const paths = out.split('\0').filter(Boolean);
  return { paths: paths.slice(0, MAX_TREE), truncated: paths.length > MAX_TREE };
}
