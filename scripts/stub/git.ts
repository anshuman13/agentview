// The stub's repository, all in memory: no git runs. It answers the status, the graph and the writes of Source control in
// the shapes of server/src/workspace/history/. The branch, its upstream and the remote each point at a commit, so a commit,
// a push and a pull move them and the counts follow. POST /stub/git picks the start:
//   first      fix-login, 2 commits to push
//   new        opening-hours, never pushed and without a commit of its own
//   behind     fix-login, all pushed, and 3 commits of others to pull
//   unfetched  the same, but the last fetch did not see those 3
//   conflict   fix-login, 2 commits to push and 1 to pull that changed the same two files, so the pull stops
//   conflict-outside  a merge that has stopped on a file outside the chat's folder, and nothing changed in it
//   staged-outside  as first, with a file staged outside the chat's folder; staged-outside-many has three
//   blocked    3 commits to pull, and the change in src/login.ts is in the way until the pull sets it aside
//   blocked-clash     the same, but the change does not fit the new text and stays in the stash until it is removed
//   blocked-new       the same, but the file in the way is not in git
//   blocked-conflict  a change to package.json is in the way, and the pull then stops as in `conflict`
// Each starts with the first changed files again. `slow-stage` lets the next stage take one step of /stub/pace, and
// `failing-stage` refuses it after that. A message, a fetch, a pull and a push take one step of /stub/pace.
// On /stub/fail the body `hook` stands for 30 lines of a failing hook.
import { plural } from '../../shared/util';
import { commitFiles, discardFiles, projectChanges, refillProject, setText, textOf } from './project';
import { paceMs } from './prompt';

interface Ref {
  name: string;
  kind: string;
  message?: string;
}
interface Commit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  at: number;
  subject: string;
  refs: Ref[];
  // What a commit made here says and holds.
  message?: string;
  files?: { path: string; status: string; add: number; del: number }[];
}
interface Change {
  path: string;
  status: string;
  staged: boolean;
  conflict?: true;
}
// A file both sides changed: its two texts, none where that side deleted it, and what the merge left on disk.
interface Clash {
  ours: string;
  theirs?: string;
  left: string;
}
interface Repo {
  // What is in the way of a pull, and what the pull set aside until its merge ends.
  blocked?: 'back' | 'clash' | 'new';
  aside?: Change[];
  branch: string;
  head: string;
  // The remote branch as last fetched, and as it is. A branch that was never pushed has neither.
  upstream?: string;
  remote?: string;
  made: Commit[];
  changed: Change[];
  lastFetch: number;
  // The stash entry a clash left.
  kept?: string;
  // Files staged outside the chat's folder, which the next commit takes.
  stagedOutside?: string[];
  // A merge that stopped, with the texts from before it.
  stopped?: { clashes: Record<string, Clash>; before: Record<string, string>; outside?: string[] };
}

const STARTED = Date.now();
const HOUR = 3_600_000;
// Refs with full hashes, so a ref row finds its commit in the graph.
export const full = (h: string) => h.padEnd(40, '0');
// A commit only the reflog still knows, as after Drop Commit.
export const DROPPED = full('d0d0d0d');
const GRAPH_TOTAL = 1000;
const people = [
  ['Ada Lovelace', 'ada@example.com'],
  ['Grace Hopper', 'grace@example.com'],
  ['Linus', 'linus@example.com'],
];
const commit = (
  hash: string,
  parents: string[],
  who: number,
  hoursAgo: number,
  subject: string,
  refs: Ref[] = [],
): Commit => ({
  hash: full(hash),
  parents: parents.map(full),
  author: people[who][0],
  email: people[who][1],
  at: STARTED - hoursAgo * HOUR,
  subject,
  refs,
});

// A message that is longer than the page gives it room for.
const SEARCH_MESSAGE = `Search by author (#12)

The search box took a customer's name only. Most questions start from
the person who wrote the order, so the box now reads both: a word that
matches an author lists that author's orders first, and the customers
after them.

What changed:
- the index holds the author's name and mail address beside the customer
- a name with an accent is found without it, so "Zoe" finds "Zoë"
- two words narrow the list, in any order
- an empty box shows the last ten orders, as before

Left out on purpose:
- orders from before 2020 have no author, and are found by customer only
- the mail address is searched whole, so a part of it finds nothing

The index is built again at the first start, which took 40 seconds for
200 000 orders on the test server. Until it is ready the old search
answers.

Tested with the 30 names from the support list, and by hand in the shop.`;

// A branch with a merged feature branch and a tag, then a long straight history to 1000 commits.
const TOP = [
  commit('abc1234', ['def5678'], 0, 1, 'Keep the user signed in for an hour after login'),
  commit('def5678', ['e1e1e1e'], 1, 2, 'Add a test'),
  commit('e1e1e1e', ['f0f0f0f', 'b2b2b2b'], 2, 30, 'Merge branch feature/search into main', [
    { name: 'main', kind: 'branch' },
    { name: 'origin/main', kind: 'remote' },
  ]),
  { ...commit('b2b2b2b', ['b1b1b1b'], 1, 50, 'Search by author (#12)'), message: SEARCH_MESSAGE },
  commit('f0f0f0f', ['a0a0a0a'], 0, 80, 'Show the branch in the header', [
    { name: 'v1.2.0', kind: 'tag', message: 'Release 1.2' },
  ]),
  commit('b1b1b1b', ['a0a0a0a'], 1, 120, 'Start the search box', [{ name: 'feature/search', kind: 'branch' }]),
];
const REST = Array.from({ length: GRAPH_TOTAL - TOP.length }, (_, i) => {
  const parent = i + 1 < GRAPH_TOTAL - TOP.length ? [`a${String(i + 1).padStart(6, '0')}`] : [];
  return commit(
    i === 0 ? 'a0a0a0a' : `a${String(i).padStart(6, '0')}`,
    parent,
    i % 3,
    200 + i * 24,
    `Change number ${GRAPH_TOTAL - TOP.length - i}`,
    i === 700 ? [{ name: 'v0.1.0', kind: 'tag' }] : [],
  );
});
// What others pushed to fix-login.
const THEIRS = [
  commit('c3c3c3c', ['c2c2c2c'], 1, 0.2, 'Say why a session ended'),
  commit('c2c2c2c', ['c1c1c1c'], 1, 0.4, 'Test the reset mail'),
  commit('c1c1c1c', ['abc1234'], 2, 0.6, 'Send the reset mail in the language of the store'),
];

// What others pushed after the same commit as the two on fix-login.
const PARTED = commit('c4c4c4c', ['e1e1e1e'], 1, 0.5, 'End a session after half an hour');

const TEN =
  'src/routes.ts src/session.ts src/mail/reset.ts src/login.test.ts src/pages/SignIn.tsx docs/login.md package.json bun.lock';
const firstChanges = (): Change[] => [
  { path: 'src/login.ts', status: 'M', staged: false },
  { path: 'src/session/a-rather-long-folder-name/store.ts', status: 'A', staged: true },
  ...(process.env.STUB_LARGE === '1' ? TEN.split(' ') : []).map((path) => ({ path, status: 'M', staged: false })),
];

const [MINE, MAIN, TIP] = [full('abc1234'), full('e1e1e1e'), full('c3c3c3c')];
const STARTS: Record<string, Pick<Repo, 'branch' | 'head' | 'upstream' | 'remote'>> = {
  first: { branch: 'fix-login', head: MINE, upstream: MAIN, remote: MAIN },
  new: { branch: 'opening-hours', head: MAIN },
  behind: { branch: 'fix-login', head: MINE, upstream: TIP, remote: TIP },
  unfetched: { branch: 'fix-login', head: MINE, upstream: MINE, remote: TIP },
  conflict: { branch: 'fix-login', head: MINE, upstream: PARTED.hash, remote: PARTED.hash },
  'staged-outside': { branch: 'fix-login', head: MINE, upstream: MAIN, remote: MAIN },
  'staged-outside-many': { branch: 'fix-login', head: MINE, upstream: MAIN, remote: MAIN },
  'conflict-outside': { branch: 'fix-login', head: MINE, upstream: PARTED.hash, remote: PARTED.hash },
};
const STAGED_OUTSIDE: Record<string, string[] | undefined> = {
  'staged-outside': ['../a.ts'],
  'staged-outside-many': ['../a.ts', '../b.ts', '../docs/c.md'],
};
const PACKAGE: Change = { path: 'package.json', status: 'M', staged: false };
const UNTRACKED = 'src/mail/reset.ts';
const start = (state: string): Repo => ({
  ...STARTS[state.startsWith('blocked') ? (state === 'blocked-conflict' ? 'conflict' : 'behind') : state],
  made: [],
  ...(state.startsWith('blocked') && {
    blocked: state === 'blocked-new' ? 'new' : state === 'blocked-clash' ? 'clash' : 'back',
  }),
  stagedOutside: STAGED_OUTSIDE[state],
  ...(state === 'conflict-outside' && { stopped: { clashes: {}, before: {}, outside: ['../a.ts'] } }),
  changed: state.startsWith('conflict')
    ? []
    : state === 'blocked-conflict'
      ? [PACKAGE]
      : [...firstChanges(), ...(state === 'blocked-new' ? [{ path: UNTRACKED, status: '?', staged: false }] : [])],
  lastFetch: Date.now() - 300_000,
});
let repo = start('first');
// How the next stage goes when it is not done at once.
let nextStage: 'slow-stage' | 'failing-stage' | undefined;

export function setGit(state: string): boolean {
  if (state === 'slow-stage' || state === 'failing-stage') {
    nextStage = state;
    return true;
  }
  if (!Object.hasOwn(STARTS, state) && !/^blocked(-clash|-new|-conflict)?$/.test(state)) return false;
  repo = start(state);
  refillProject();
  if (state.includes('conflict')) commitFiles(projectChanges().map((c) => c.path));
  return true;
}

export const HOOK = [
  'Checks before the commit or push',
  ...Array.from({ length: 24 }, (_, i) => `ok    src/stores/store-${1001 + i}/hours.test.ts`),
  'FAIL  src/login.test.ts',
  '      a session ends after an hour',
  '      expected 3600, got 60',
  '1 of 25 test files failed',
  'error: the hook stopped with code 1',
].join('\n');

const byHash = () => new Map([...repo.made, ...THEIRS, PARTED, ...TOP, ...REST].map((c) => [c.hash, c]));
// The commit and all before it.
function reach(from?: string) {
  const all = byHash();
  const seen = new Set<string>();
  const next = from ? [from] : [];
  for (let h = next.pop(); h; h = next.pop()) {
    if (seen.has(h)) continue;
    seen.add(h);
    next.push(...(all.get(h)?.parents ?? []));
  }
  return seen;
}
const only = (a?: string, b?: string) => {
  const has = reach(b);
  return [...reach(a)].filter((h) => !has.has(h));
};
// Without an upstream git gives no counts.
const counts = () =>
  repo.upstream
    ? { ahead: only(repo.head, repo.upstream).length, behind: only(repo.upstream, repo.head).length }
    : { ahead: 0, behind: 0 };
const upstreamName = () => (repo.upstream ? { upstream: `origin/${repo.branch}` } : {});

// The commits a ref leads to, newest first, with the refs where they point now.
function log(): Commit[] {
  const { branch, head, upstream } = repo;
  const at = (hash: string): Ref[] => [
    ...(hash === head ? [{ name: branch, kind: 'head' }] : []),
    ...(hash === MINE && branch !== 'fix-login' ? [{ name: 'fix-login', kind: 'branch' }] : []),
    ...(hash === upstream ? [{ name: `origin/${branch}`, kind: 'remote' }] : []),
  ];
  const shown = new Set([...reach(head), ...reach(upstream), ...(branch === 'fix-login' ? [] : reach(MINE))]);
  return [...repo.made, ...THEIRS, PARTED, ...TOP, ...REST]
    .filter((c) => shown.has(c.hash))
    .map((c) => ({ ...c, refs: [...at(c.hash), ...c.refs] }));
}

const paging = (u: URL) => [Number(u.searchParams.get('skip') ?? 0), Number(u.searchParams.get('limit') ?? 200)];
const graphPage = (u: URL) => {
  const [skip, limit] = paging(u);
  const all = log();
  const commits = all.slice(skip, skip + limit);
  const base = commits.findIndex((c) => c.hash === MAIN);
  if (base >= 0)
    commits.splice(base, 0, {
      ...commits[base],
      hash: full('5a5a5a5'),
      parents: [commits[base].hash],
      subject: 'WIP on main: half-done search',
      refs: [{ name: 'stash@{0}', kind: 'stash' }],
    });
  return {
    commits,
    head: repo.branch,
    ...upstreamName(),
    ...counts(),
    lastFetch: repo.lastFetch,
    origin: 'git@github.com:o/r.git',
    local: only(repo.head, repo.upstream ?? MAIN),
    ...(repo.stopped && { operation: 'merge', branch: repo.branch }),
    more: skip + limit < all.length,
  };
};
const commitDetails = (u: URL) => {
  const hash = u.searchParams.get('hash') ?? '';
  const [author, email] = people[0];
  if (hash.startsWith('5a5a5a5'))
    return {
      hash,
      parents: [MAIN, full('1d1d1d1'), full('3e3e3e3')],
      author,
      email,
      coAuthors: [],
      at: STARTED - HOUR,
      message: 'WIP on main: half-done search',
      files: [
        { path: 'src/search.ts', status: 'M', add: 4, del: 1 },
        { path: 'src/search.test.ts', status: '?', add: 0, del: 0 },
      ],
    };
  if (hash === DROPPED)
    return {
      hash,
      parents: [full('def5678')],
      author,
      email,
      coAuthors: [],
      at: STARTED - 2 * HOUR,
      message: 'Cache the session token',
      files: [
        { path: 'src/session.ts', status: 'M', add: 3, del: 0 },
        { path: 'docs/logo.png', status: 'M', add: 0, del: 0 },
      ],
    };
  const c = byHash().get(hash);
  if (!c) return Response.json({ error: 'unknown commit' }, { status: 404 });
  return {
    hash: c.hash,
    parents: c.parents,
    author: c.author,
    email: c.email,
    coAuthors: c.hash === MINE ? [{ name: people[1][0], email: people[1][1] }] : [],
    at: c.at,
    message: c.message ?? `${c.subject}\n\nThe session now lasts an hour; the test covers the expiry.`,
    files: c.files ?? [
      { path: 'src/login.ts', status: 'M', add: 12, del: 3 },
      { path: 'src/login.test.ts', status: 'A', add: 40, del: 0 },
      { path: 'src/auth/session.ts', from: 'src/session.ts', status: 'R', add: 2, del: 2 },
    ],
  };
};
const graphSearch = (u: URL) => {
  const q = (u.searchParams.get('q') ?? '').trim().toLowerCase();
  const [skip, limit] = paging(u);
  const [, kind, text = ''] = /^(?:(author|sha):\s*)?(.*)$/.exec(q) ?? [];
  const hits = log().filter((c) =>
    kind === 'sha'
      ? c.hash.startsWith(text)
      : (kind === 'author' ? `${c.author} <${c.email}>` : c.subject).toLowerCase().includes(text),
  );
  return { commits: hits.slice(skip, skip + limit), more: skip + limit < hits.length };
};
const fileLog = (u: URL) => {
  const commits = u.searchParams.get('lines') ? [TOP[0]] : [TOP[0], TOP[3], TOP[5]];
  return { commits: commits.map((c) => ({ ...c, refs: [] })), more: false };
};
const gitRefs = () => ({
  branches: [
    { name: repo.branch, hash: repo.head, current: true, ...upstreamName(), ...counts() },
    { name: 'main', hash: MAIN, current: false, upstream: 'origin/main', ahead: 0, behind: 0 },
    {
      name: 'feature/search',
      hash: full('b1b1b1b'),
      current: false,
      upstream: 'origin/feature/search',
      ahead: 0,
      behind: 0,
      gone: true,
    },
  ],
  remotes: [
    {
      name: 'origin',
      url: 'git@github.com:o/r.git',
      head: 'main',
      branches: [
        { name: 'main', hash: MAIN },
        ...(repo.upstream ? [{ name: repo.branch, hash: repo.upstream }] : []),
        { name: 'release', hash: full('f0f0f0f') },
      ],
    },
  ],
  tags: [
    { name: 'v1.2.0', hash: full('f0f0f0f'), message: 'Release 1.2', tagger: 'Ada', at: STARTED - 24 * HOUR },
    { name: 'v0.1.0', hash: full('a000700'), unpushed: true },
  ],
  stashes: [
    {
      ref: 'stash@{0}',
      hash: full('c0c0c0c'),
      at: STARTED - 2 * HOUR,
      subject: 'WIP on fix-login: abc1234 Keep the user signed in',
      files: [
        { path: 'src/login.ts', status: 'M', staged: false },
        { path: 'src/session.ts', status: '?', staged: false },
      ],
    },
  ],
  worktrees: [
    { path: '/work/app', branch: repo.branch, hash: repo.head, current: true },
    { path: '/work/app-search', branch: 'feature/search', hash: full('b1b1b1b'), current: false },
  ],
  contributors: people.map(([name, email], i) => ({ name, email, commits: 340 - i * 7 })),
});
const graphStats = (u: URL) =>
  Object.fromEntries(
    (u.searchParams.get('hashes') ?? '')
      .split(',')
      .filter(Boolean)
      .map((h, i) => [h, { add: 3 + ((i * 7) % 40), del: (i * 3) % 12, files: 1 + (i % 4) }]),
  );

// The changed files, and what was saved or made since.
const allChanged = () => [
  ...repo.changed,
  ...projectChanges().filter((c) => !repo.changed.some((f) => f.path === c.path)),
];

export const gitGet: Record<string, (u: URL) => unknown> = {
  '/api/git/status': () => ({
    branch: repo.branch,
    ...counts(),
    hashes: { 'w:src/login.ts': 'a1', 's:src/session/a-rather-long-folder-name/store.ts': 'b2' },
    files: allChanged(),
    ...((repo.stagedOutside || repo.stopped?.outside) && {
      outside: { staged: repo.stagedOutside ?? [], conflicts: repo.stopped?.outside ?? [] },
    }),
  }),
  '/api/git/graph': graphPage,
  '/api/git/stats': graphStats,
  '/api/git/search': graphSearch,
  '/api/git/refs': gitRefs,
  '/api/git/details': commitDetails,
  '/api/git/log': fileLog,
};

interface Sent {
  id?: string;
  paths?: string[];
  message?: string;
  amend?: boolean;
  path?: string;
  side?: string;
  force?: boolean;
  autostash?: boolean;
  hash?: string;
}

// A new file is untracked until it is staged.
function stage(paths: string[], staged: boolean) {
  const [from, to] = staged ? ['?', 'A'] : ['A', '?'];
  repo.changed = allChanged().map(({ conflict, ...f }) =>
    paths.includes(f.path)
      ? { ...f, staged, status: f.status === from ? to : f.status }
      : { ...f, ...(conflict && { conflict }) },
  );
}

function discard(paths: string[]) {
  const torn = repo.changed.find((f) => f.conflict && paths.includes(f.path));
  if (torn) throw new Error(`error: path '${torn.path}' is unmerged`);
  return keepCopy(paths, () => {
    repo.changed = allChanged().filter((f) => f.staged || !paths.includes(f.path));
    discardFiles(paths);
  });
}

// The copies kept before an undo: the texts of its files and their rows, and the texts right after it.
interface Copy {
  files: string[];
  texts: (string | undefined)[];
  rows: Change[];
  after: (string | undefined)[];
}
const copies = new Map<string, Copy>();

function keepCopy(files: string[], undo: () => void) {
  const texts = files.map(textOf);
  const rows = allChanged().filter((f) => files.includes(f.path));
  undo();
  const id = `copy-${copies.size + 1}`;
  copies.set(id, { files, texts, rows, after: files.map(textOf) });
  return { undone: { id, files } };
}

function bringBack({ id = '', force }: Sent) {
  const copy = copies.get(id);
  if (!copy) throw new Error('That copy is gone. Mekk keeps copies for 7 days');
  const changed = copy.files.filter((p, i) => ![copy.after[i], copy.texts[i]].includes(textOf(p)));
  if (changed.length && !force) return { changed };
  return keepCopy(copy.files, () => {
    for (const [i, p] of copy.files.entries()) setText(p, copy.texts[i]);
    repo.changed = [...repo.changed.filter((f) => !copy.files.includes(f.path)), ...copy.rows];
  });
}

let made = 0;
function addCommit(c: Pick<Commit, 'parents' | 'subject' | 'message' | 'files'>) {
  made += 1;
  const [author, email] = people[0];
  const hash = `${made.toString(16).padStart(3, '0')}feed`.padEnd(40, '0');
  repo.made.unshift({ hash, author, email, at: Date.now(), refs: [], ...c });
  repo.head = hash;
}

// The server's sentence, server/src/workspace/history/marks.ts.
function refuseMarks(force?: boolean) {
  if (force) return;
  const at = (path: string) =>
    (textOf(path) ?? '').split('\n').findIndex((l) => l.startsWith('<<<<<<< ') || l.startsWith('>>>>>>> ')) + 1;
  const marked = allChanged().filter((f) => f.staged && at(f.path));
  const more = marked.length - 1;
  if (marked.length)
    throw new Error(
      `${marked[0].path} still has the marks of a conflict on line ${at(marked[0].path)}${more ? `, and ${plural(more, 'other file')} too` : ''}`,
    );
}

function makeCommit({ message = '', amend, force }: Sent) {
  if (!message.trim()) throw new Error('Commit message is empty');
  const staged = allChanged().filter((f) => f.staged);
  const last = byHash().get(repo.head);
  if (amend && (last?.parents.length ?? 0) > 1) throw new Error('A merge commit cannot be amended');
  if (amend && reach(repo.upstream ?? MAIN).has(repo.head)) throw new Error('This commit is already pushed');
  if (!amend && !staged.length) throw new Error('Command failed: git commit -q -m ...');
  refuseMarks(force);
  const files = staged.map((f) => ({ path: f.path, status: f.status, add: 6, del: f.status === 'A' ? 0 : 2 }));
  repo.changed = allChanged().filter((f) => !f.staged);
  repo.stagedOutside = undefined;
  commitFiles(staged.map((f) => f.path));
  addCommit({
    parents: amend ? (last?.parents ?? []) : [repo.head],
    subject: message.trim().split('\n')[0],
    message: message.trim(),
    files: [...(amend ? (last?.files ?? []) : []), ...files],
  });
}

function describe({ amend }: Sent) {
  const all = allChanged();
  const staged = all.filter((f) => f.staged);
  const files = staged.length || amend ? staged : all;
  if (!files.length && !amend) throw new Error('Nothing to describe');
  const names = files.map((f) => f.path);
  if (names.includes('src/login.ts')) return { message: 'Keep a session for an hour and return the user' };
  return {
    message: names.some((n) => n.endsWith('/store.ts')) ? 'Keep sessions in a store' : 'Tidy the sign-in pages',
  };
}

function fetchRemote() {
  if (repo.upstream) repo.upstream = repo.remote;
  repo.lastFetch = Date.now();
}

const NO_FORWARD = `hint: Diverging branches can't be fast-forwarded, you need to either:
hint:
hint: 	git merge --no-ff
hint:
hint: or:
hint:
hint: 	git rebase
hint:
hint: Disable this message with "git config set advice.diverging false"
fatal: Not possible to fast-forward, aborting.`;
const NO_UPSTREAM = `There is no tracking information for the current branch.
Please specify which branch you want to merge with.
See git-pull(1) for details.

    git pull <remote> <branch>`;

const LOGIN = 'src/login.ts';
const GONE = 'src/old-auth.ts';
const GUIDE = 'docs/login.md';
// Both sides changed LOGIN, the others deleted GONE, and only they changed GUIDE.
function stopMerge() {
  const [login, gone, guide] = [LOGIN, GONE, GUIDE].map((p) => textOf(p) ?? '');
  const [mine, theirs] = ['const ttl = 3600;\nconst user = find(id);', 'const ttl = 1800;'];
  const marked = `<<<<<<< HEAD\n${mine}\n=======\n${theirs}\n>>>>>>> ${PARTED.hash}`;
  const left = login.replace(mine, marked);
  repo.stopped = {
    clashes: {
      [LOGIN]: { ours: login, theirs: login.replace(mine, theirs), left },
      [GONE]: { ours: gone, left: gone },
    },
    before: { [LOGIN]: login, [GONE]: gone, [GUIDE]: guide },
  };
  setText(LOGIN, left);
  setText(GUIDE, guide.replace('one hour', 'half an hour'));
  repo.changed = [
    ...allChanged().filter((f) => ![LOGIN, GONE, GUIDE].includes(f.path)),
    { path: GUIDE, status: 'M', staged: true },
    { path: LOGIN, status: 'M', staged: false, conflict: true },
    { path: GONE, status: 'M', staged: false, conflict: true },
  ];
  throw new Error('Pull stopped on conflicts');
}

const unmarked = (s: string) =>
  s
    .split('\n')
    .filter((l) => !/^(<{7}|={7}|>{7})/.test(l))
    .join('\n');
function resolveFile({ path = '', side, force }: Sent) {
  if (side !== 'ours' && side !== 'theirs') throw new Error('side must be ours or theirs');
  const clash = repo.changed.some((f) => f.path === path && f.conflict) && repo.stopped?.clashes[path];
  if (!clash) throw new Error(`${path} has no conflicts`);
  if (!force && clash.theirs !== undefined && unmarked(textOf(path) ?? '') !== unmarked(clash.left))
    throw new Error(`${path} has edits beyond the conflict markers`);
  setText(path, clash[side]);
  repo.changed = repo.changed.filter((f) => f.path !== path);
  // My side is what the last commit has, so git lists it no more.
  if (side === 'theirs') repo.changed.push({ path, status: clash.theirs === undefined ? 'D' : 'M', staged: true });
}

function abortMerge() {
  if (!repo.stopped) throw new Error('fatal: There is no merge to abort (MERGE_HEAD missing).');
  const { before } = repo.stopped;
  for (const [path, text] of Object.entries(before)) setText(path, text);
  commitFiles(Object.keys(before));
  repo.changed = repo.changed.filter((f) => !Object.hasOwn(before, f.path));
  endMerge();
}

function endMerge() {
  repo.changed.push(...(repo.aside ?? []));
  repo.aside = undefined;
  repo.stopped = undefined;
}

function mergeCommit(files: Commit['files'] = []) {
  addCommit({
    parents: [repo.head, repo.upstream ?? MAIN],
    subject: `Merge branch '${repo.branch}' of github.com:o/r into ${repo.branch}`,
    files,
  });
}

function finishMerge({ force }: Sent) {
  if (!repo.stopped) throw new Error('fatal: There is no merge in progress (MERGE_HEAD missing).');
  if (repo.stopped.outside || repo.changed.some((f) => f.conflict))
    throw new Error('error: Committing is not possible because you have unmerged files.');
  refuseMarks(force);
  const staged = allChanged().filter((f) => f.staged);
  repo.changed = allChanged().filter((f) => !f.staged);
  commitFiles(staged.map((f) => f.path));
  mergeCommit(staged.map((f) => ({ path: f.path, status: f.status, add: 1, del: 1 })));
  endMerge();
}

const CLASHED = `Applying autostash resulted in conflicts.
Your changes are safe in the stash.
You can run "git stash pop" or "git stash drop" at any time.`;
// The pull is refused, or sets the change that is in the way aside. True when that change does not fit afterwards.
function clear(ahead: number, autostash?: boolean) {
  const { blocked } = repo;
  if (!blocked) return false;
  const inWay = blocked === 'new' ? UNTRACKED : ahead ? PACKAGE.path : LOGIN;
  const own = allChanged().filter((f) => f.path === inWay);
  if (!own.length) return false;
  if (blocked === 'new') throw new Error(`Untracked files (1 file) block the pull\n${inWay}`);
  if (!autostash) throw new Error(`Local changes to 1 file block the pull\n${inWay}`);
  repo.blocked = undefined;
  if (ahead) {
    repo.aside = own;
    repo.changed = repo.changed.filter((f) => f.path !== inWay);
  }
  return blocked === 'clash';
}

function clashLogin() {
  const mine = 'const ttl = 3600;';
  const marked = `<<<<<<< Updated upstream\nconst ttl = 1800;\n=======\n${mine}\n>>>>>>> Stashed changes`;
  setText(LOGIN, (textOf(LOGIN) ?? '').replace(mine, marked));
  repo.changed = allChanged().map((f) => (f.path === LOGIN ? { ...f, staged: false, conflict: true } : f));
  repo.kept = full('15b8061');
  return { clash: CLASHED, kept: repo.kept };
}

function dropStash({ hash }: Sent) {
  if (!hash || hash !== repo.kept) throw new Error('That copy is no longer in the stash');
  repo.kept = undefined;
}

function pull(merge: boolean, autostash?: boolean) {
  if (!repo.upstream) throw new Error(NO_UPSTREAM);
  fetchRemote();
  const { ahead, behind } = counts();
  if (!behind) return { pulled: 0 };
  const clashes = clear(ahead, autostash);
  if (!ahead) repo.head = repo.upstream;
  else if (!merge) throw new Error(NO_FORWARD);
  else if (repo.upstream === PARTED.hash) stopMerge();
  else mergeCommit();
  return { pulled: behind, ...(clashes && clashLogin()) };
}

function push() {
  if (!repo.upstream || only(repo.remote, repo.head).length === 0) {
    repo.upstream = repo.head;
    repo.remote = repo.head;
    return;
  }
  const seen = repo.upstream === repo.remote;
  const why = seen
    ? [
        'the tip of your current branch is behind',
        'its remote counterpart. If you want to integrate the remote changes,',
      ]
    : [
        'the remote contains work that you do not',
        'have locally. This is usually caused by another repository pushing to',
      ];
  throw new Error(`To github.com:o/r.git
 ! [rejected]        ${repo.branch} -> ${repo.branch} (${seen ? 'non-fast-forward' : 'fetch first'})
error: failed to push some refs to 'github.com:o/r.git'
hint: Updates were rejected because ${why.join('\nhint: ')}
hint: ${seen ? "use 'git pull' before pushing again." : "the same ref. If you want to integrate the remote changes, use\nhint: 'git pull' before pushing again."}
hint: See the 'Note about fast-forwards' in 'git push --help' for details.`);
}

const slow = async <T>(act: () => T) => {
  await Bun.sleep(paceMs());
  return act();
};
const ACTIONS: Record<string, (sent: Sent) => unknown> = {
  stage: ({ paths = [] }) => {
    const how = nextStage;
    nextStage = undefined;
    if (!how) return stage(paths, true);
    return slow(() => {
      if (how === 'failing-stage') throw new Error("Unable to create '.git/index.lock': File exists");
      stage(paths, true);
    });
  },
  unstage: ({ paths = [] }) => stage(paths, false),
  discard: ({ paths = [] }) => discard(paths),
  revert: ({ paths = [] }) =>
    keepCopy(paths, () => {
      repo.changed = allChanged().filter((f) => !paths.includes(f.path));
      discardFiles(paths);
    }),
  'bring-back': bringBack,
  commit: makeCommit,
  'commit-message': (sent) => slow(() => describe(sent)),
  fetch: () => slow(fetchRemote),
  pull: ({ autostash }) => slow(() => pull(false, autostash)),
  'pull-merge': ({ autostash }) => slow(() => pull(true, autostash)),
  push: () => slow(push),
  'resolve-file': resolveFile,
  'stash-drop': dropStash,
  'merge-abort': abortMerge,
  'merge-continue': finishMerge,
};

// Answers a write of Source control; null for any other request.
export function gitWrite(method: string, path: string, body: string): Promise<Response> | null {
  const route = path.startsWith('/api/git/') ? path.slice('/api/git/'.length) : '';
  if (method !== 'POST' || !Object.hasOwn(ACTIONS, route)) return null;
  return (async () => {
    try {
      const said = await ACTIONS[route](JSON.parse(body || '{}') as Sent);
      return Response.json({ ok: true, ...(said as object | undefined) });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  })();
}
