import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { BlameCommit, GitBlame, GraphSearch } from '../../../../shared/protocol.js';
import { safeGit } from '../git.js';
import { CO_AUTHORS, parseCoAuthors } from './commit.js';
import { safeResolve } from '../paths.js';
import { logPage, paging } from './graph.js';

export const UNCOMMITTED = '0'.repeat(40);

// `git blame --porcelain`: a header `<hash> <orig> <final> [count]` per line, commit fields the first time a hash shows, then `\t<line>`.
export function parseBlame(out: string): GitBlame {
  const commits: Record<string, BlameCommit> = {};
  const hunks: GitBlame['hunks'] = [];
  let current: BlameCommit | undefined;
  let hash = '';
  let line = 0;
  let orig = 0;
  for (const l of out.split('\n')) {
    if (l.startsWith('\t')) {
      const last = hunks.at(-1);
      if (last?.hash === hash && last.start + last.count === line && last.orig + last.count === orig) last.count++;
      else hunks.push({ hash, start: line, count: 1, orig });
      continue;
    }
    const head = /^([0-9a-f]{40}) (\d+) (\d+)/.exec(l);
    if (head) {
      [, hash] = head;
      orig = Number(head[2]);
      line = Number(head[3]);
      current = commits[hash] ??= { author: '', email: '', at: 0, subject: '', message: '', path: '' };
      continue;
    }
    if (current) setField(current, l, hash === UNCOMMITTED);
  }
  return { hunks, commits };
}

// One `key value` line of a commit's porcelain fields.
function setField(c: BlameCommit, l: string, uncommitted: boolean) {
  const sp = l.indexOf(' ');
  const [key, value] = [l.slice(0, sp), l.slice(sp + 1)];
  if (key === 'author') c.author = value;
  else if (key === 'author-mail') c.email = value.replace(/^<|>$/g, '');
  else if (key === 'author-time') c.at = Number(value) * 1000;
  else if (key === 'summary' && !uncommitted) c.subject = c.message = value;
  else if (key === 'filename') c.path ||= value;
  else if (key === 'previous') [c.base, c.from] = [value.slice(0, 40), value.slice(41)];
}

const rel = (cwd: string, query: URLSearchParams) => path.relative(cwd, safeResolve(cwd, query.get('path') ?? ''));

// The commit `rev=` names, or an error for an unknown one.
async function commitOf(cwd: string, rev: string) {
  const hash = rev.startsWith('-')
    ? ''
    : (await safeGit(cwd, ['rev-parse', '--verify', '-q', `${rev}^{commit}`], [0, 1])).trim();
  if (!hash) throw new Error(`Unknown revision: ${rev}`);
  return hash;
}

const IGNORE_REVS = '.git-blame-ignore-revs';

// `.git-blame-ignore-revs` at the root, unless git's `blame.ignoreRevsFile` already names a file.
async function ignoreRevs(cwd: string) {
  if (!existsSync(path.join(cwd, IGNORE_REVS))) return [];
  const set = (await safeGit(cwd, ['config', 'blame.ignoreRevsFile'], [0, 1])).trim();
  return set ? [] : ['--ignore-revs-file', IGNORE_REVS];
}

// Blame of the file as it is on disk, or with `rev=` as it was in that commit; a file git does not track gives no hunks.
// `ws=0` ignores whitespace changes.
export async function blame(cwd: string, query: URLSearchParams): Promise<GitBlame> {
  const file = rel(cwd, query);
  const rev = query.get('rev');
  const at = rev ? [await commitOf(cwd, rev)] : [];
  const ws = query.get('ws') === '0' ? ['-w'] : [];
  const args = ['blame', '--porcelain', ...ws, ...(await ignoreRevs(cwd)), ...at, '--', file];
  const result = parseBlame(await safeGit(cwd, args, rev ? [0] : [0, 128]));
  const hashes = Object.keys(result.commits).filter((h) => h !== UNCOMMITTED);
  if (hashes.length) {
    const out = await safeGit(cwd, [
      'log',
      '--no-walk=unsorted',
      '-z',
      `--format=%H%x1f${CO_AUTHORS}%x1f%B`,
      ...hashes,
    ]);
    for (const rec of out.split('\0')) {
      const [h, co, body] = rec.replace(/^\n/, '').split('\x1f');
      const c = result.commits[h];
      if (!c || body === undefined) continue;
      c.message = body.trim();
      const coAuthors = parseCoAuthors(co);
      if (coAuthors.length) c.coAuthors = coAuthors;
    }
  }
  const [me, origin] = await Promise.all([
    safeGit(cwd, ['config', 'user.email'], [0, 1]).then((s) => s.trim()),
    safeGit(cwd, ['remote', 'get-url', 'origin'], [0, 2]).then(
      (s) => s.trim(),
      () => '',
    ),
  ]);
  return { ...result, ...(me && { me }), ...(origin && { origin }) };
}

// The commits of one file, following renames, or of a folder (git refuses --follow there), or with `lines=a,b` only those that touched lines a to b.
export async function fileLog(cwd: string, query: URLSearchParams): Promise<GraphSearch> {
  const { skip, limit } = paging(query);
  const file = rel(cwd, query);
  const lines = query.get('lines');
  if (lines && !/^\d+,\d+$/.test(lines)) throw new Error('lines must be start,end');
  if (lines) return logPage(cwd, ['-s', `-L${lines}:${file}`, 'HEAD'], skip, limit);
  const dir = statSync(path.join(cwd, file), { throwIfNoEntry: false })?.isDirectory();
  const args = dir ? ['HEAD', '--', file] : ['--follow', 'HEAD', '--', file];
  return logPage(cwd, args, skip, limit);
}
