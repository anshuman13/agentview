import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type {
  GitOperation,
  GitRevFile,
  GraphCommit,
  GraphPage,
  GraphRef,
  GraphSearch,
  GraphStats,
} from '../../../../shared/protocol.js';
import { diffSince, parseLog, SAFE_GIT, safeGit } from '../git.js';
import { safeResolve } from '../paths.js';

export const PAGE = 200;
const MAX_PAGE = 1000;
const ALL_REFS = ['--branches', '--remotes', '--tags', 'HEAD'];
const LOG = ['log', '--date-order', '-z', '--decorate=full', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%s%x1f%D'];

const trimmed = (p: Promise<string>) => p.then((s) => s.trim()).catch(() => '');
const upstreamOf = (cwd: string) =>
  trimmed(safeGit(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']));

type Scope = { revs: string[]; keep: (r: GraphRef) => boolean };

const HIDE_KINDS = [
  { prefix: 'refs/heads/', list: '--branches', kind: 'branch' },
  { prefix: 'refs/remotes/', list: '--remotes', kind: 'remote' },
  { prefix: 'refs/tags/', list: '--tags', kind: 'tag' },
] as const;

// `hide` full ref names (repeatable), without HEAD's branch, as the ref list and label each one leaves.
async function hiddenOf(cwd: string, query: URLSearchParams) {
  const hide = query.getAll('hide');
  if (!hide.length) return [];
  const branch = await trimmed(safeGit(cwd, ['symbolic-ref', '-q', 'HEAD'], [0, 1]));
  return hide.flatMap((ref) => {
    const k = HIDE_KINDS.find((h) => ref.startsWith(h.prefix));
    return k && ref !== branch ? [{ list: k.list, kind: k.kind, name: ref.slice(k.prefix.length) }] : [];
  });
}

// Hidden refs leave the walk through `--exclude` before their kind's ref list, and lose their labels.
function withHidden(scope: Scope, hidden: Awaited<ReturnType<typeof hiddenOf>>): Scope {
  if (!hidden.length) return scope;
  const revs = scope.revs.flatMap((rev) => [
    ...hidden.filter((h) => h.list === rev).map((h) => `--exclude=${h.name}`),
    rev,
  ]);
  const gone = new Set(hidden.map((h) => `${h.kind}:${h.name}`));
  return { revs, keep: (r) => scope.keep(r) && !gone.has(`${r.kind}:${r.name}`) };
}

// `scope` narrows the walk: `current` to HEAD and its upstream, `local` to local branches and HEAD. Refs outside it lose their labels.
async function scopeOf(cwd: string, query: URLSearchParams, upstream?: string): Promise<Scope> {
  return withHidden(await scopeRefs(cwd, query, upstream), await hiddenOf(cwd, query));
}

async function scopeRefs(cwd: string, query: URLSearchParams, upstream?: string): Promise<Scope> {
  const scope = query.get('scope');
  if (scope === 'local') return { revs: ['--branches', 'HEAD'], keep: (r) => r.kind !== 'remote' && r.kind !== 'tag' };
  if (scope !== 'current') return { revs: ALL_REFS, keep: () => true };
  const up = upstream ?? (await upstreamOf(cwd));
  return {
    revs: up ? ['HEAD', `refs/remotes/${up}`] : ['HEAD'],
    keep: (r) => r.kind === 'head' || r.kind === 'stash' || (r.kind === 'remote' && r.name === up),
  };
}

const labelled = (commits: GraphCommit[], keep: Scope['keep']) =>
  commits.map((c) => ({ ...c, refs: c.refs.filter(keep) }));

// Annotated tags' subjects by tag name, read only when the page shows a tag.
async function tagMessages(cwd: string, commits: GraphCommit[]) {
  if (!commits.some((c) => c.refs.some((r) => r.kind === 'tag'))) return commits;
  const out = await safeGit(cwd, [
    'for-each-ref',
    '--format=%(objecttype)%1f%(refname:short)%1f%(contents:subject)',
    'refs/tags',
  ]).catch(() => '');
  const notes = new Map(
    out
      .split('\n')
      .map((l) => l.split('\x1f'))
      .filter(([type, , message]) => type === 'tag' && message)
      .map(([, name, message]) => [name, message]),
  );
  const note = (r: GraphRef) => (r.kind === 'tag' && notes.get(r.name)) || undefined;
  return commits.map((c) =>
    c.refs.some(note) ? { ...c, refs: c.refs.map((r) => (note(r) ? { ...r, message: note(r) } : r)) } : c,
  );
}

async function scopedPage(cwd: string, scope: Scope, args: string[], skip: number, limit: number) {
  const page = await logPage(cwd, args, skip, limit);
  return { ...page, commits: await tagMessages(cwd, labelled(page.commits, scope.keep)) };
}

// One `%D` decoration list with full ref names: the checked-out branch, local branches, remote branches and tags.
export function parseRefs(d: string): GraphRef[] {
  const refs: GraphRef[] = [];
  for (const part of d.split(', ').filter(Boolean)) {
    if (part === 'HEAD') refs.push({ name: 'HEAD', kind: 'head' });
    else if (part.startsWith('HEAD -> '))
      refs.push({ name: part.slice(8).replace(/^refs\/heads\//, ''), kind: 'head' });
    else if (part.startsWith('tag: ')) refs.push({ name: part.slice(5).replace(/^refs\/tags\//, ''), kind: 'tag' });
    else if (part.startsWith('refs/heads/')) refs.push({ name: part.slice(11), kind: 'branch' });
    else if (part.startsWith('refs/remotes/') && !part.endsWith('/HEAD'))
      refs.push({ name: part.slice(13), kind: 'remote' });
  }
  return refs;
}

export function parseGraphLog(out: string): GraphCommit[] {
  return out
    .split('\0')
    .map((r) => r.replace(/^\n/, ''))
    .filter(Boolean)
    .map((r) => {
      const [hash, parents, author, email, ct, subject, refs] = r.split('\x1f');
      return {
        hash,
        parents: parents ? parents.split(' ') : [],
        author,
        email,
        at: Number(ct) * 1000,
        subject,
        refs: parseRefs(refs ?? ''),
      };
    });
}

export function paging(query: URLSearchParams) {
  const skip = Math.max(0, Math.floor(Number(query.get('skip')) || 0));
  const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(Number(query.get('limit')) || PAGE)));
  return { skip, limit };
}

// One more than asked tells whether another page follows. An unborn HEAD (no commits yet) gives an empty page.
export async function logPage(cwd: string, args: string[], skip: number, limit: number) {
  const out = await safeGit(cwd, [...LOG, `--skip=${skip}`, `--max-count=${limit + 1}`, ...args], [0, 128]);
  const commits = parseGraphLog(out);
  return { commits: commits.slice(0, limit), more: commits.length > limit };
}

async function gitFile(cwd: string, name: string) {
  const file = await trimmed(safeGit(cwd, ['rev-parse', '--git-path', name]));
  return file ? stat(path.resolve(cwd, file)).catch(() => null) : null;
}

const lastFetch = (cwd: string) => gitFile(cwd, 'FETCH_HEAD').then((st) => st?.mtimeMs);

const OPERATIONS: [GitOperation, string][] = [
  ['rebase', 'rebase-merge'],
  ['rebase', 'rebase-apply'],
  ['cherry-pick', 'CHERRY_PICK_HEAD'],
  ['revert', 'REVERT_HEAD'],
  ['merge', 'MERGE_HEAD'],
];

// The operation git stopped in, from the head file or rebase folder it leaves in the git dir.
export async function operation(cwd: string) {
  const found = await Promise.all(OPERATIONS.map(([, file]) => gitFile(cwd, file)));
  return OPERATIONS.find((_, i) => found[i])?.[0];
}

async function gitText(cwd: string, name: string) {
  const file = await trimmed(safeGit(cwd, ['rev-parse', '--git-path', name]));
  return file
    ? readFile(path.resolve(cwd, file), 'utf8').then(
        (t) => t.trim(),
        () => '',
      )
    : '';
}

// The branch a stopped rebase replays onto (named by name-rev, else the short sha) and the branch being rebased.
async function rebaseNames(cwd: string) {
  const read = async (name: string) =>
    (await gitText(cwd, `rebase-merge/${name}`)) || gitText(cwd, `rebase-apply/${name}`);
  const [ontoSha, head] = await Promise.all([read('onto'), read('head-name')]);
  const named =
    ontoSha &&
    (await trimmed(
      safeGit(
        cwd,
        ['name-rev', '--name-only', '--no-undefined', '--refs=refs/heads/*', '--refs=refs/remotes/*', ontoSha],
        [0, 128],
      ),
    ));
  const onto = (named && !/[~^]/.test(named) ? named.replace(/^remotes\//, '') : '') || ontoSha.slice(0, 7);
  const branch = head.replace(/^refs\/heads\//, '');
  const last = (await gitText(cwd, 'rebase-merge/done')).split('\n').pop() ?? '';
  const stop = /^e(?:dit)? ([0-9a-f]+)/.exec(last)?.[1];
  const subject = stop && (await trimmed(safeGit(cwd, ['log', '-1', '--format=%s', stop], [0, 128])));
  return {
    ...(onto && { onto }),
    ...(branch && branch !== 'detached HEAD' && { branch }),
    ...(stop && { editing: { sha: stop.slice(0, 7), subject: subject ?? '' } }),
  };
}

// The branch names on each side of a stopped rebase (onto, branch) or merge (branch, the one merged in), and the
// commit a stopped cherry-pick or revert applies (pick).
async function operationNames(cwd: string, op: GitOperation | undefined) {
  if (op === 'cherry-pick' || op === 'revert') {
    const head = await gitText(cwd, op === 'revert' ? 'REVERT_HEAD' : 'CHERRY_PICK_HEAD');
    const subject = head && (await trimmed(safeGit(cwd, ['log', '-1', '--format=%s', head], [0, 128])));
    return head ? { pick: { sha: head.slice(0, 7), subject } } : {};
  }
  if (op === 'merge') {
    const msg = await gitText(cwd, 'MERGE_MSG');
    const branch = /^Merge (?:remote-tracking )?branch(?:es)? '([^']+)'/.exec(msg)?.[1];
    return branch ? { branch } : {};
  }
  return op === 'rebase' ? rebaseNames(cwd) : {};
}

// Stashes go right above their first parent on the page that holds it, with only that parent.
async function withStashes(cwd: string, commits: GraphCommit[]) {
  const out = await safeGit(
    cwd,
    ['stash', 'list', '-z', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%gd%x1f%gs'],
    [0, 1],
  ).catch(() => '');
  const above = new Map<string, GraphCommit[]>();
  for (const r of out.split('\0').filter(Boolean)) {
    const [hash, parents, author, email, ct, ref, subject] = r.replace(/^\n/, '').split('\x1f');
    const base = parents.split(' ')[0];
    const stash = {
      hash,
      parents: [base],
      author,
      email,
      at: Number(ct) * 1000,
      subject,
      refs: [{ name: ref, kind: 'stash' as const }],
    };
    above.set(base, [...(above.get(base) ?? []), stash]);
  }
  return above.size ? commits.flatMap((c) => [...(above.get(c.hash) ?? []), c]) : commits;
}

export async function graphPage(cwd: string, query: URLSearchParams): Promise<GraphPage> {
  const { skip, limit } = paging(query);
  const upstream = await upstreamOf(cwd);
  const scope = await scopeOf(cwd, query, upstream);
  const [page, branch, fetched, origin, op, local] = await Promise.all([
    scopedPage(cwd, scope, scope.revs, skip, limit),
    trimmed(safeGit(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'], [0, 1])),
    lastFetch(cwd),
    trimmed(safeGit(cwd, ['remote', 'get-url', 'origin'])),
    operation(cwd),
    trimmed(safeGit(cwd, ['rev-list', '--max-count=500', 'HEAD', '--not', '--remotes'], [0, 128])),
  ]);
  const head = branch || (await trimmed(safeGit(cwd, ['rev-parse', '--short', 'HEAD'])));
  const names = await operationNames(cwd, op);
  let ahead = 0;
  let behind = 0;
  if (upstream) {
    const counts = await trimmed(safeGit(cwd, ['rev-list', '--left-right', '--count', 'HEAD...@{u}']));
    [ahead, behind] = counts.split(/\s+/).map((n) => Number(n) || 0);
  }
  return {
    ...page,
    head,
    ...(upstream && { upstream }),
    ahead,
    behind,
    ...(fetched !== undefined && { lastFetch: fetched }),
    ...(origin && { origin }),
    ...(op && { operation: op, ...names }),
    ...(local && { local: local.split('\n') }),
    commits: await withStashes(cwd, page.commits),
  };
}

export interface SearchQuery {
  sha?: string;
  authors: string[];
  files: string[];
  changes: string[];
  message: string;
  since?: string;
  before?: string;
}

const TOKEN = /\b(author|file|change|sha|since|before):\s*(?:"([^"]*)"|(\S+))/gi;

const DATE = /^[\w.:-]+$/;
const LISTS = { author: 'authors', file: 'files', change: 'changes' } as const;

function addToken(out: SearchQuery, k: string, value: string) {
  if (k === 'since' || k === 'before') {
    if (!DATE.test(value)) throw new Error(`Not a date: ${k}:${value}`);
    out[k] = value;
  } else if (k === 'sha') out.sha = value;
  else out[LISTS[k as keyof typeof LISTS]].push(value);
}

// Every `author:`, `file:` and `change:` token (a value with spaces in double quotes), `since:` and `before:` dates for git, plus the rest as message text; `sha:` stands alone.
export function parseSearch(q: string): SearchQuery {
  const out: SearchQuery = { authors: [], files: [], changes: [], message: '' };
  const rest = q.replace(TOKEN, (_, kind: string, quoted: string | undefined, bare: string | undefined) => {
    const value = (quoted ?? bare ?? '').trim();
    if (value) addToken(out, kind.toLowerCase(), value);
    return ' ';
  });
  out.message = rest.replace(/\s+/g, ' ').trim();
  return out;
}

async function shaSearch(cwd: string, scope: Scope, text: string, skip: number, limit: number) {
  if (!/^[0-9a-f]+$/i.test(text)) return { commits: [], more: false };
  const prefix = text.toLowerCase();
  const all = (await safeGit(cwd, ['rev-list', ...scope.revs], [0, 128])).split('\n');
  const hits = all.filter((h) => h.startsWith(prefix));
  const slice = hits.slice(skip, skip + limit);
  if (!slice.length) return { commits: [], more: false };
  const out = await safeGit(cwd, [...LOG, '--no-walk=unsorted', ...slice]);
  return { commits: labelled(parseGraphLog(out), scope.keep), more: hits.length > skip + limit };
}

// Commits over the scope's refs matching every filter: message and author ignoring case, changed file, a change that adds or removes a string (`-S`), a commit date range, or a sha prefix.
export async function searchCommits(cwd: string, query: URLSearchParams): Promise<GraphSearch> {
  const { skip, limit } = paging(query);
  const { sha, authors, files, changes, message, since, before } = parseSearch(query.get('q') ?? '');
  const scope = await scopeOf(cwd, query);
  if (sha) return shaSearch(cwd, scope, sha, skip, limit);
  if (!authors.length && !files.length && !changes.length && !message && !since && !before)
    return { commits: [], more: false };
  if (changes.length > 1) throw new Error('Search one change: at a time');
  const args = [
    '-i',
    '--fixed-strings',
    '--all-match',
    ...authors.map((a) => `--author=${a}`),
    ...(message ? [`--grep=${message}`] : []),
    ...changes.map((c) => `-S${c}`),
    ...(since ? [`--since=${since}`] : []),
    ...(before ? [`--before=${before}`] : []),
    ...scope.revs,
  ];
  const paths = files.flatMap((f) => [`:(glob,icase)**/*${f}*`, `:(glob,icase)**/*${f}*/**`]);
  return scopedPage(cwd, scope, paths.length ? [...args, '--', ...paths] : args, skip, limit);
}

const MAX_STATS = 200;
const HASH = /^[0-9a-f]{4,40}$/i;

// Added and deleted lines and files per commit; a merge counts against its first parent.
export async function commitStats(cwd: string, query: URLSearchParams): Promise<GraphStats> {
  const hashes = (query.get('hashes') ?? '').split(',').filter(Boolean);
  if (hashes.length > MAX_STATS) throw new Error('At most 200 hashes');
  if (!hashes.every((h) => HASH.test(h))) throw new Error('hashes must be commit hashes');
  if (!hashes.length) return {};
  const out = await safeGit(cwd, [
    'show',
    '--numstat',
    '--diff-merges=first-parent',
    '--no-ext-diff',
    '--format=%x00%H',
    ...hashes,
  ]);
  const stats: GraphStats = {};
  for (const chunk of out.split('\0').filter(Boolean)) {
    const [hash, ...lines] = chunk.split('\n');
    const s = { add: 0, del: 0, files: 0 };
    for (const l of lines) {
      const [add, del] = l.split('\t');
      if (del === undefined) continue;
      s.add += Number(add) || 0;
      s.del += Number(del) || 0;
      s.files++;
    }
    stats[hash] = s;
  }
  return stats;
}

const REV = /^(HEAD|[0-9a-f]{4,40})([~^]\d*)*$/i;
const MAX_FILE = 2_000_000;

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};
const imageType = (rel: string) => IMAGE_TYPES[path.extname(rel).slice(1).toLowerCase()];

// `rev:./path` for a revision or INDEX, after checking both.
function revSpec(cwd: string, query: URLSearchParams) {
  const rev = query.get('rev') ?? '';
  if (rev !== 'INDEX' && !REV.test(rev)) throw new Error('rev must be a commit hash');
  const rel = path.relative(cwd, safeResolve(cwd, query.get('path') ?? ''));
  return { rel, spec: `${rev === 'INDEX' ? '' : rev}:./${rel}` };
}

// A file as it was at a revision (`abc^` for its parent, INDEX for the staged text). Missing at that revision, or no
// such revision, gives exists false. An image is marked and left unread; `blobAt` serves its bytes.
export async function fileAt(cwd: string, query: URLSearchParams): Promise<GitRevFile> {
  const { rel, spec } = revSpec(cwd, query);
  const none = { exists: false, binary: false, content: '' };
  if ((await trimmed(safeGit(cwd, ['cat-file', '-t', spec]))) !== 'blob') return none;
  if (imageType(rel)) return { exists: true, binary: false, image: true, content: '' };
  if (Number(await trimmed(safeGit(cwd, ['cat-file', '-s', spec]))) > MAX_FILE)
    return { exists: true, binary: true, content: '' };
  const content = await safeGit(cwd, ['cat-file', 'blob', spec]);
  return content.includes('\0')
    ? { exists: true, binary: true, content: '' }
    : { exists: true, binary: false, content };
}

// An image's bytes at a revision or INDEX, with its content type.
export async function blobAt(cwd: string, query: URLSearchParams) {
  const { rel, spec } = revSpec(cwd, query);
  const type = imageType(rel);
  if (!type) throw new Error('not an image');
  if ((await trimmed(safeGit(cwd, ['cat-file', '-t', spec]))) !== 'blob')
    throw new Error('no such file at this revision');
  const proc = Bun.spawn(['git', ...SAFE_GIT, 'cat-file', 'blob', spec], {
    cwd,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const body = await new Response(proc.stdout).arrayBuffer();
  if ((await proc.exited) !== 0) throw new Error('no such file at this revision');
  return new Response(body, {
    headers: {
      'content-type': type,
      'cache-control': 'no-cache',
      'content-security-policy': "default-src 'none'",
      'x-content-type-options': 'nosniff',
    },
  });
}

const MAX_COMPARE_COMMITS = 50;

async function verify(cwd: string, ref: string) {
  if (!ref || ref.startsWith('-')) throw new Error('Pick two refs to compare');
  const hash = await trimmed(safeGit(cwd, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]));
  if (!hash) throw new Error(`Unknown ref: ${ref}`);
  return hash;
}

const WORKTREE = 'WORKTREE';

// Two refs compared: two-dot diffs a against b, three-dot diffs their merge base against b. Commits are those in b and
// not in a. b WORKTREE diffs a (or its merge base with HEAD) against the working files, without untracked files or
// commits; `from` is the commit diffed from.
export async function compareRefs(cwd: string, query: URLSearchParams) {
  const work = query.get('b') === WORKTREE;
  const [a, b] = await Promise.all([
    verify(cwd, query.get('a') ?? ''),
    verify(cwd, work ? 'HEAD' : (query.get('b') ?? '')),
  ]);
  const three = query.get('mode') === '3';
  const from = three ? await trimmed(safeGit(cwd, ['merge-base', a, b])) : a;
  if (!from) throw new Error('These refs share no history');
  const ws = query.get('ws') !== '0';
  if (work) return { ...(await diffSince(cwd, from, [], undefined, ws)), commits: [], from };
  const [diff, log] = await Promise.all([
    diffSince(cwd, from, [b], undefined, ws),
    safeGit(cwd, ['log', `--max-count=${MAX_COMPARE_COMMITS}`, '--format=%h%x1f%ct%x1f%s', `${a}..${b}`]),
  ]);
  return { ...diff, commits: parseLog(log) };
}
