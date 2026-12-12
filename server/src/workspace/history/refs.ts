import path from 'node:path';
import type {
  GitFile,
  GitReflog,
  GitRefs,
  RefBranch,
  RefContributor,
  RefRemote,
  RefStash,
  RefWorktree,
} from '../../../../shared/protocol.js';
import { execText } from '../../execText.js';
import { safeGit } from '../git.js';

const MAX_STASHES = 50;
const FIELDS = (...f: string[]) => `--format=${f.join('%1f')}`;
const rows = (out: string) =>
  out
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\x1f'));

// `ahead 1, behind 2`, `ahead 1`, `gone` or empty, from %(upstream:track,nobracket).
export function parseTrack(track: string) {
  const n = (k: string) => Number(new RegExp(`${k} (\\d+)`).exec(track)?.[1] ?? 0);
  return { ahead: n('ahead'), behind: n('behind'), ...(track === 'gone' && { gone: true }) };
}

async function branches(cwd: string): Promise<RefBranch[]> {
  const out = await safeGit(cwd, [
    'for-each-ref',
    FIELDS('%(refname:short)', '%(objectname)', '%(HEAD)', '%(upstream:short)', '%(upstream:track,nobracket)'),
    'refs/heads',
  ]);
  return rows(out).map(([name, hash, head, upstream, track]) => ({
    name,
    hash,
    current: head === '*',
    ...(upstream && { upstream }),
    ...parseTrack(track ?? ''),
  }));
}

async function remotes(cwd: string): Promise<RefRemote[]> {
  const [names, refs] = await Promise.all([
    safeGit(cwd, ['remote']),
    safeGit(cwd, ['for-each-ref', FIELDS('%(refname)', '%(objectname)', '%(symref:short)'), 'refs/remotes']),
  ]);
  return Promise.all(
    names
      .split('\n')
      .filter(Boolean)
      .map(async (name) => {
        const url = (await safeGit(cwd, ['remote', 'get-url', name]).catch(() => '')).trim();
        const prefix = `refs/remotes/${name}/`;
        const branches = rows(refs)
          .filter(([ref]) => ref.startsWith(prefix) && ref !== `${prefix}HEAD`)
          .map(([ref, hash]) => ({ name: ref.slice(13), hash }));
        const head = rows(refs)
          .find(([ref]) => ref === `${prefix}HEAD`)?.[2]
          ?.slice(name.length + 1);
        return { name, url, ...(head && { head }), branches };
      }),
  );
}

// The tag names on origin; null without an origin or when it cannot be reached in time.
// Kept per repo folder until an action that changes origin's or the local tags clears it.
const originTagCache = new Map<string, Promise<Set<string> | null>>();

export const clearOriginTags = (cwd: string) => originTagCache.delete(cwd);

function originTags(cwd: string) {
  let tags = originTagCache.get(cwd);
  if (!tags) {
    tags = lsRemoteTags(cwd);
    originTagCache.set(cwd, tags);
  }
  return tags;
}

async function lsRemoteTags(cwd: string) {
  const remotes = (await safeGit(cwd, ['remote'])).split('\n');
  if (!remotes.includes('origin')) return null;
  // biome-ignore lint/style/noProcessEnv: git inherits the server's environment
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const out = await execText('git', ['ls-remote', '--tags', 'origin'], { cwd, env, timeout: 15_000 }).catch(() => null);
  if (out === null) return null;
  return new Set(
    rows(out).map((l) =>
      l[0]
        .split('\t')[1]
        ?.replace(/^refs\/tags\//, '')
        .replace(/\^\{\}$/, ''),
    ),
  );
}

// A tag's hash is the commit it points at, also for annotated tags, which add their message, tagger and date.
// `unpushed` marks a tag origin lacks.
async function tags(cwd: string) {
  const out = await safeGit(cwd, [
    'for-each-ref',
    '--sort=-creatordate',
    FIELDS(
      '%(refname:short)',
      '%(objectname)',
      '%(*objectname)',
      '%(objecttype)',
      '%(contents:subject)',
      '%(taggername)',
      '%(taggerdate:unix)',
    ),
    'refs/tags',
  ]);
  const remote = out.trim() ? await originTags(cwd) : null;
  return rows(out).map(([name, hash, peeled, type, message, tagger, at]) => ({
    name,
    hash: peeled || hash,
    ...(type === 'tag' && message && { message }),
    ...(type === 'tag' && tagger && { tagger }),
    ...(type === 'tag' && at && { at: Number(at) * 1000 }),
    ...(remote && !remote.has(name) && { unpushed: true as const }),
  }));
}

const STATUS: Record<string, GitFile['status']> = { M: 'M', A: 'A', D: 'D', R: 'R', C: 'A', T: 'M' };

export function parseNameStatus(out: string): GitFile[] {
  return rows(out.replaceAll('\t', '\x1f')).map(([s, ...paths]) => ({
    path: paths.at(-1) ?? '',
    status: STATUS[s[0]] ?? 'M',
    staged: false,
  }));
}

async function stashes(cwd: string): Promise<RefStash[]> {
  const out = await safeGit(cwd, ['stash', 'list', `--max-count=${MAX_STASHES}`, '--format=%gd%x1f%H%x1f%ct%x1f%gs']);
  return Promise.all(
    rows(out).map(async ([ref, hash, ct, subject]) => ({
      ref,
      hash,
      at: Number(ct) * 1000,
      subject,
      files: await stashFiles(cwd, hash),
    })),
  );
}

// Tracked changes diff the stash against its first parent; files kept by `stash push -u` sit in its third parent.
async function stashFiles(cwd: string, hash: string): Promise<GitFile[]> {
  const [tracked, untracked] = await Promise.all([
    safeGit(cwd, ['diff', '--name-status', '-M', `${hash}^1`, hash]),
    safeGit(cwd, ['ls-tree', '-r', '--full-tree', '--name-only', `${hash}^3`]).catch(() => ''),
  ]);
  const extra = untracked.split('\n').filter(Boolean);
  return [...parseNameStatus(tracked), ...extra.map((p) => ({ path: p, status: '?' as const, staged: false }))];
}

export function parseWorktrees(out: string, cwd: string): RefWorktree[] {
  return out
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n');
      const get = (k: string) => lines.find((l) => l.startsWith(`${k} `))?.slice(k.length + 1);
      const wt = get('worktree') ?? '';
      const branch = get('branch')?.replace(/^refs\/heads\//, '');
      return {
        path: wt,
        ...(branch && { branch }),
        hash: get('HEAD') ?? '',
        current: path.resolve(wt) === path.resolve(cwd),
      };
    })
    .filter((w) => w.path);
}

async function worktrees(cwd: string) {
  const top = (await safeGit(cwd, ['rev-parse', '--show-toplevel'])).trim();
  return parseWorktrees(await safeGit(cwd, ['worktree', 'list', '--porcelain']), top);
}

// `   12\tName <mail>` lines from `git shortlog -sne`.
export function parseShortlog(out: string): RefContributor[] {
  return out
    .split('\n')
    .map((l) => /^\s*(\d+)\t(.*?)\s*<(.*)>$/.exec(l))
    .filter((m) => m !== null)
    .map(([, n, name, email]) => ({ name, email, commits: Number(n) }));
}

async function contributors(cwd: string) {
  const out = await safeGit(
    cwd,
    [
      'shortlog',
      '-sne',
      '--group=author',
      '--group=trailer:co-authored-by',
      '--branches',
      '--remotes',
      '--tags',
      'HEAD',
    ],
    [0, 128],
  );
  return parseShortlog(out);
}

const REFLOG_PAGE = 100;

// HEAD's reflog, newest first, 100 entries a page: where commits a rewrite or reset dropped can be found again. A repo
// without commits has none.
export async function reflog(cwd: string, query: URLSearchParams): Promise<GitReflog> {
  const skip = Math.max(0, Math.floor(Number(query.get('skip')) || 0));
  const limit = Math.min(REFLOG_PAGE, Math.max(1, Math.floor(Number(query.get('limit')) || REFLOG_PAGE)));
  const out = await safeGit(
    cwd,
    ['reflog', '-z', `--skip=${skip}`, `--max-count=${limit + 1}`, '--format=%H%x1f%gd%x1f%gs%x1f%ct'],
    [0, 128],
  );
  const entries = out
    .split('\0')
    .filter((l) => l.trim())
    .map((l) => {
      const [hash, selector, action, ct] = l.trim().split('\x1f');
      return { hash, selector, action, at: Number(ct) * 1000 };
    });
  return { entries: entries.slice(0, limit), more: entries.length > limit };
}

export async function gitRefs(cwd: string): Promise<GitRefs> {
  const [b, r, t, s, w, c] = await Promise.all([
    branches(cwd),
    remotes(cwd),
    tags(cwd),
    stashes(cwd),
    worktrees(cwd),
    contributors(cwd),
  ]);
  return { branches: b, remotes: r, tags: t, stashes: s, worktrees: w, contributors: c };
}
