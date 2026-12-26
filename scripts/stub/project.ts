// The stub's code folder: 25 files in 6 folders, 3000 with STUB_LARGE=1. /api/files, /api/dir, /api/file and /api/search
// answer from it as server/src/workspace/ does. A save, a new file, a rename and a delete stay in memory until the stub stops.
import { matchRanges, searchRegex } from '../../shared/text/searchQuery';
import type { PlacesReply, SearchHit, SearchReply } from '../../shared/protocol';
import { globSpecs, hitText, searchOptions } from '../../server/src/workspace/search';

// `head` is the text of the last commit; a file git does not track has none.
interface Held {
  text: string;
  head?: string;
  mtime: number;
}
type Reply = { status?: number; body: unknown };

const MAX_HITS = 200;
const STARTED = Date.now() - 3_600_000;

const TEXTS: Record<string, string> = {
  'README.md': `# Web shop sign-in

The sign-in pages of the web shop, and the mail they send.

## Start

\`\`\`bash
bun install
bun run dev
\`\`\`

## Where things are

- \`src/login.ts\` signs a user in and starts a session
- \`src/session\` keeps the sessions
- \`src/mail\` sends the reset and welcome mail
- \`data/stores.csv\` has the stores the sign-in page lists
`,
  'bun.lock': '{\n  "lockfileVersion": 1,\n  "packages": {}\n}\n',
  'package.json': `{
  "name": "shop-sign-in",
  "private": true,
  "scripts": {
    "dev": "bun --watch src/index.ts",
    "test": "bun test"
  }
}
`,
  'tsconfig.json': '{\n  "compilerOptions": {\n    "strict": true,\n    "target": "esnext"\n  }\n}\n',
  'data/stores.csv': `number,name,city,opens,closes
1001,Harbour,Bergen,09:00,20:00
1002,Station,Oslo,07:00,22:00
1003,Old Town,Trondheim,10:00,18:00
1004,Riverside,Drammen,09:00,20:00
1005,Hill Street,Oslo,10:00,19:00
1006,Lighthouse,Bodø,10:00,18:00
`,
  'docs/login.md': `# Signing in

1. The user fills in an email address and a password.
2. The server checks them and starts a session of one hour.
3. A session that ended sends the user to the sign-in form, with a line that says why.

A failed sign-in does not say which of the two was wrong.
`,
  'docs/release.md': `# Release

Merge to main, wait for the checks, then press Deploy. Staging gets every merge by itself.

When a release goes wrong, open Deploy and choose rollback on the release before it.

Production waits for a person. Look at the sign-in page on staging first, sign in with a test user, ask for a new password, open the link in the mail, and sign out again. If one of those steps fails, leave production as it is, write down what you saw, and tell the others in the shop's chat. Nothing is lost by waiting a day, and a rollback takes ten minutes.
`,
  'src/config.ts': `export const config = {
  port: 3000,
  mailFrom: 'shop@example.com',
  // Minutes until a session ends.
  sessionMinutes: 60,
  resetMinutes: 15,
};
`,
  'src/index.ts': `import { config } from './config';
import { routes } from './routes';

Bun.serve({ port: config.port, fetch: (req) => routes(req) });
console.log(\`sign-in on :\${config.port}\`);
`,
  'src/login.test.ts': `import { expect, test } from 'bun:test';
import { startSession } from './session';

test('a session lasts an hour', () => {
  const session = startSession('ada');
  expect(session.endsAt - session.startedAt).toBe(3_600_000);
});
`,
  'src/old-auth.ts': `// The sign-in before sessions; only the old till still calls it.
export function basicAuth(header: string) {
  const [name, password] = atob(header.replace('Basic ', '')).split(':');
  return { name, password };
}
`,
  'src/routes.ts': `import { endSession, sessionOf } from './session';
import { sendReset } from './mail/reset';

export async function routes(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (pathname === '/logout') {
    endSession(req);
    return Response.redirect('/sign-in');
  }
  if (pathname === '/reset') return sendReset(await req.json());
  const session = sessionOf(req);
  if (!session) return Response.redirect('/sign-in?ended=1');
  return Response.json({ user: session.user });
}
`,
  'src/session.test.ts': `import { expect, test } from 'bun:test';
import { isOver, startSession } from './session';

test('a new session is not over', () => {
  expect(isOver(startSession('ada'))).toBe(false);
});
`,
  'src/session.ts': `import { config } from './config';
import { store } from './session/a-rather-long-folder-name/store';

export interface Session {
  id: string;
  user: string;
  startedAt: number;
  endsAt: number;
}

export function startSession(user: string): Session {
  const startedAt = Date.now();
  const session = { id: crypto.randomUUID(), user, startedAt, endsAt: startedAt + config.sessionMinutes * 60_000 };
  store.set(session.id, session);
  return session;
}

export const isOver = (session: Session) => session.endsAt < Date.now();

const idOf = (req: Request) => /session=([\\w-]+)/.exec(req.headers.get('cookie') ?? '')?.[1] ?? '';

export function sessionOf(req: Request) {
  const session = store.get(idOf(req));
  return session && !isOver(session) ? session : null;
}

export const endSession = (req: Request) => store.delete(idOf(req));
`,
  'src/users.ts': `const users = new Map([
  ['ada', { id: 'ada', email: 'ada@example.com' }],
  ['bo', { id: 'bo', email: 'bo@example.com' }],
]);

export const find = (id: string) => users.get(id) ?? null;
`,
  'src/mail/index.ts': `import { config } from '../config';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export const send = (mail: Mail) => console.log('mail', config.mailFrom, mail.to, mail.subject);
`,
  'src/mail/reset.ts': `import { config } from '../config';
import { send } from './index';

export function sendReset({ email }: { email: string }) {
  send({
    to: email,
    subject: 'Choose a new password',
    text: \`The link works for \${config.resetMinutes} minutes.\`,
  });
  return Response.json({ sent: true });
}
`,
  'src/mail/welcome.ts': `import { send } from './index';

export const sendWelcome = (to: string) => send({ to, subject: 'Welcome to the shop', text: 'Good to have you here.' });
`,
  'src/pages/Account.tsx': `import type { Session } from '../session';

export const Account = ({ session }: { session: Session }) => (
  <main>
    <h1>{session.user}</h1>
    <a href="/logout">Sign out</a>
  </main>
);
`,
  'src/pages/Reset.tsx': `export const Reset = () => (
  <form method="post" action="/reset">
    <label>
      Email <input name="email" type="email" required />
    </label>
    <button>Send the link</button>
  </form>
);
`,
  'src/pages/SignIn.tsx': `export const SignIn = ({ ended }: { ended: boolean }) => (
  <form method="post" action="/login">
    {ended && <p>Your session has ended. Sign in again to go on.</p>}
    <label>
      Email <input name="email" type="email" required />
    </label>
    <label>
      Password <input name="password" type="password" required />
    </label>
    <button>Sign in</button>
  </form>
);
`,
  'src/pages/style.css': `form {
  display: grid;
  gap: 12px;
  max-width: 320px;
}

button {
  border-radius: 6px;
}
`,
  'src/session/a-rather-long-folder-name/migrate.ts': `import { store } from './store';

// Sessions from before the hour was a setting have no end.
export function migrate() {
  for (const session of store.values()) session.endsAt ||= session.startedAt + 3_600_000;
}
`,
  'src/session/a-rather-long-folder-name/store.ts': `import type { Session } from '../../session';

export const store = new Map<string, Session>();
`,
};

const files = new Map<string, Held>();
const wasThere = new Set<string>();
// The file last read or saved, which /stub/file changes.
let last = 'src/login.ts';

function put(path: string, text: string, head?: string) {
  files.set(path, { text, head, mtime: STARTED });
  wasThere.add(path);
}

const PARTS = ['hours', 'prices', 'stock', 'staff', 'index'];
const storeText = (store: number, part: string) =>
  `// ${part} of store ${store}\nexport const store = ${store};\n\nexport function ${part}(day: string) {\n  return \`${part} of store \${store} on \${day}\`;\n}\n`;

let filled: { login: { text: string; head: string }; large: boolean } | undefined;

// Brings the project back as it was at the start.
export function refillProject() {
  files.clear();
  if (filled) fillProject(filled.login, filled.large);
}

// login.ts has its own changed text, and store.ts is new, as the stub's git status says.
export function fillProject(login: { text: string; head: string }, large: boolean) {
  filled = { login, large };
  for (const [path, text] of Object.entries(TEXTS)) put(path, text, path.endsWith('/store.ts') ? undefined : text);
  put('src/login.ts', login.text, login.head);
  for (let i = 0; large && files.size < 3000; i++) {
    const [store, part] = [1000 + Math.floor(i / PARTS.length), PARTS[i % PARTS.length] ?? ''];
    const text = storeText(store, part);
    put(`src/stores/region-${store % 12}/store-${store}/${part}.ts`, text, text);
  }
}

// The agent's paths start with the chat's folder.
const inProject = (u: URL) => (u.searchParams.get('path') ?? '').replace(/^\/repo\//, '');
const paths = () => [...files.keys()].sort();

function dir(u: URL) {
  const at = inProject(u);
  const prefix = at ? `${at}/` : '';
  const found = new Map<string, boolean>();
  for (const p of files.keys()) {
    if (!p.startsWith(prefix)) continue;
    const [name = '', ...deeper] = p.slice(prefix.length).split('/');
    if (name) found.set(name, deeper.length > 0);
  }
  return [...found]
    .map(([name, isDir]) => ({ name, dir: isDir, hidden: false }))
    .sort((a, b) =>
      a.dir === b.dir
        ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        : a.dir
          ? -1
          : 1,
    );
}

const globs = (list: string | undefined) =>
  globSpecs(list, false).map((spec) => new Bun.Glob(spec.replace(/^:\([\w,]+\)/, '')));

function hitsIn(path: string, re: RegExp): SearchHit[] {
  const lines = files.get(path)?.text.split('\n') ?? [];
  return lines.flatMap((full, i) => {
    const found = matchRanges(full, re);
    return found.length ? [{ path, line: i + 1, ...hitText(full, found) }] : [];
  });
}

function found(u: URL): { hits: SearchHit[]; error?: string } {
  const o = searchOptions(u.searchParams);
  const query = u.searchParams.get('q') ?? '';
  const q = o.regex ? query : query.trim();
  if (q.length < 2) return { hits: [] };
  const re = searchRegex(q, o);
  if ('error' in re) return { hits: [], error: re.error };
  const [only, not] = [globs(o.include), globs(o.exclude)];
  const hits = paths()
    .filter((p) => !(only.length && !only.some((g) => g.match(p))) && !not.some((g) => g.match(p)))
    .flatMap((p) => hitsIn(p, re));
  return { hits };
}

function search(u: URL): SearchReply {
  const { hits, error } = found(u);
  return { hits: hits.slice(0, MAX_HITS), more: hits.length > MAX_HITS, error };
}

const mtimeOf = (path: string) => files.get(path)?.mtime ?? 0;

function places(u: URL): PlacesReply {
  const { hits, error } = found(u);
  const list = Object.entries(Object.groupBy(hits, (h) => h.path)).map(([path, on = []]) => ({
    path,
    mtime: mtimeOf(path),
    lines: on.map((h) => h.line),
    places: on.reduce((n, h) => n + (h.ranges?.length ?? 0), 0),
  }));
  return { files: list, error };
}

// A file the project never had, such as a sketch, gets `other`.
const read = (other: () => unknown) => (u: URL) => {
  const path = inProject(u);
  const held = files.get(path);
  if (held) last = path;
  else if (!wasThere.has(path)) return other();
  const { text = '', head = '', mtime = 0 } = held ?? {};
  return { path, content: text, original: head, mtime, encoding: 'utf8' };
};

export const projectGet = (other: () => unknown): Record<string, (u: URL) => unknown> => ({
  '/api/files': paths,
  '/api/dir': dir,
  '/api/file': read(other),
  '/api/search': search,
  '/api/search/places': places,
});

// What differs from the last commit, for the git status.
export const projectChanges = () => {
  const changed = [...files].filter(([, f]) => f.text !== f.head);
  return changed.map(([path, f]) => ({ path, status: f.head === undefined ? '?' : 'M', staged: false }));
};

// What a commit took is the last commit's text now.
export function commitFiles(paths: string[]) {
  for (const p of paths) {
    const held = files.get(p);
    if (held) held.head = held.text;
  }
}

export const textOf = (path: string) => files.get(path)?.text;

// Writes a file as git would, or deletes it without a text.
export function setText(path: string, text?: string) {
  if (text === undefined) files.delete(path);
  else files.set(path, { text, head: files.get(path)?.head, mtime: Date.now() });
}

// Puts the last commit's text back; a file git does not track goes.
export function discardFiles(paths: string[]) {
  for (const p of paths) {
    const held = files.get(p);
    if (held?.head === undefined) files.delete(p);
    else files.set(p, { ...held, text: held.head, mtime: Date.now() });
  }
}

const refused = (error: string): Reply => ({ status: 500, body: { error } });
const under = (path: string) => paths().filter((p) => p === path || p.startsWith(`${path}/`));

function save(u: URL, text: string): Reply {
  const path = inProject(u);
  const held = files.get(path);
  const mtime = Number(u.searchParams.get('mtime')) || held?.mtime;
  if (held && mtime !== held.mtime && !u.searchParams.has('force'))
    return { status: 409, body: { error: 'Changed on disk' } };
  files.set(path, { text, head: held?.head, mtime: Date.now() });
  wasThere.add(path);
  last = path;
  return { body: { path, size: text.length, mtime: files.get(path)?.mtime } };
}

function create({ path = '', dir: isDir }: { path?: string; dir?: boolean }): Reply {
  if (under(path).length) return refused(`${path.split('/').pop()} already exists`);
  // The project holds files only, so a new folder starts with an empty one.
  const at = isDir ? `${path}/.gitkeep` : path;
  put(at, '');
  return { body: { path } };
}

function rename({ from = '', to = '' }: { from?: string; to?: string }): Reply {
  if (!under(from).length) return refused(`${from} does not exist`);
  if (under(to).length) return refused(`${to.split('/').pop()} already exists`);
  for (const old of under(from)) {
    const held = files.get(old);
    if (!held) continue;
    files.delete(old);
    files.set(to + old.slice(from.length), { ...held, head: undefined });
  }
  return { body: { path: to } };
}

function remove({ path = '' }: { path?: string }): Reply {
  if (!under(path).length) return refused(`${path} does not exist`);
  for (const p of under(path)) files.delete(p);
  return { body: { trashed: true } };
}

const FS: Record<string, (body: { path?: string; dir?: boolean; from?: string; to?: string }) => Reply> = {
  '/api/fs/create': create,
  '/api/fs/rename': rename,
  '/api/fs/delete': remove,
};

// Answers a save, a new file, a rename or a delete; null for any other request.
export function projectWrite(method: string, u: URL, body: string): Reply | null {
  if (method === 'PUT' && u.pathname === '/api/file') return save(u, body);
  const act = method === 'POST' ? FS[u.pathname] : undefined;
  return act ? act(JSON.parse(body || '{}')) : null;
}

// Adds a line at the end of the file last read or saved, or of ?path, as another program would.
export function changeOnDisk(path = last): string | null {
  const held = files.get(path);
  if (!held) return null;
  files.set(path, { ...held, text: `${held.text}// Changed by another program.\n`, mtime: Date.now() });
  return path;
}
