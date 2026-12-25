import { existsSync } from 'node:fs';
import { lstat, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inside } from '../../../shared/util.js';
import { SKETCH_DIRS, sketchRename, sketchTitle } from '../../../shared/text/sketches.js';
import { MEKK_DIR, OLD_DIR } from '../../../shared/workspace/mekk.js';
import { ASK_DIRS } from '../../../shared/workspace/workspace.js';
import { expandHome, workspaceRoots } from '../settings.js';
import { type Encoding, type FolderList, isEncoding } from '../../../shared/protocol.js';
import { decodeText, detectEncoding, encodeText } from './encoding.js';
import { git } from './git.js';
import { onDisk } from './mekk.js';
import { safeResolve } from './paths.js';

export { safeResolve };

const HIDDEN = new Set(['node_modules', '.git', 'dist']);

// Read per call, so the roots follow the settings file and tests can stub HOME and AGENTVIEW_ROOTS after import.
export const workspaceDirs = () =>
  // biome-ignore lint/style/noProcessEnv: read per call; test-setup.ts clears it
  process.env.AGENTVIEW_ROOTS
    ? // biome-ignore lint/style/noProcessEnv: read per call; test-setup.ts clears it
      process.env.AGENTVIEW_ROOTS.split(':')
        .filter(Boolean)
        .map((r) => path.resolve(expandHome(r)))
    : workspaceRoots();
export const askFolder = (profile: keyof typeof ASK_DIRS) => path.join(os.homedir(), ASK_DIRS[profile]);

export const allowedFolder = (dir: string) =>
  dir === askFolder('work') ||
  dir === askFolder('personal') ||
  [...workspaceDirs(), path.join(os.homedir(), '.paseo/worktrees')].some((r) => inside(dir, r) && dir !== r);

export async function listFiles(cwd: string): Promise<string[]> {
  try {
    const list = async (...of: string[]) => (await git(cwd, ['ls-files', '-z', ...of])).split('\0').filter(Boolean);
    const [all, deleted] = await Promise.all([list('--cached', '--others', '--exclude-standard'), list('--deleted')]);
    const gone = new Set(deleted);
    return [...new Set(all)].filter((p) => !gone.has(p)).sort();
  } catch {
    return walk(cwd, '');
  }
}

async function walk(root: string, rel: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(path.join(root, rel), { withFileTypes: true });
  for (const e of entries) {
    if (HIDDEN.has(e.name)) continue;
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(root, p)));
    else out.push(p);
  }
  return out;
}

const MAX_SKETCHES = 200;

// Regular .html files directly in the chat's sketch folders, newest first; a name in .mekk/sketches hides the
// same name in the older folders. Symlinks and folders are not listed.
export async function listSketches(cwd: string) {
  const byName = new Map<string, { name: string; path: string; mtime: number }>();
  for (const rel of SKETCH_DIRS) {
    const dir = path.join(cwd, rel);
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const found = await Promise.all(
      entries
        .filter((e) => e.isFile() && e.name.endsWith('.html') && !byName.has(e.name))
        .map(async (e) => {
          const mtime = (await stat(path.join(dir, e.name)).catch(() => null))?.mtimeMs;
          return mtime === undefined ? null : { name: e.name, path: `${rel}/${e.name}`, mtime };
        }),
    );
    for (const f of found) if (f) byName.set(f.name, f);
  }
  return [...byName.values()].sort((a, b) => b.mtime - a.mtime).slice(0, MAX_SKETCHES);
}

async function sketchFile(cwd: string, name: string) {
  if (sketchRename(name) !== name) throw new Error('not a sketch');
  for (const rel of SKETCH_DIRS) {
    const abs = path.join(cwd, rel, name);
    if ((await lstat(abs).catch(() => null))?.isFile()) return { abs, rel };
  }
  throw new Error('Sketch not found');
}

export async function renameSketch(cwd: string, name: string, title: string) {
  const from = await sketchFile(cwd, name);
  const to = sketchRename(title);
  if (!to) throw new Error('Not a valid sketch name');
  const taken = await Promise.all(SKETCH_DIRS.map((rel) => lstat(path.join(cwd, rel, to)).catch(() => null)));
  if (to !== name && taken.some(Boolean)) throw new Error(`A sketch named ${sketchTitle(to)} exists`);
  await rename(from.abs, path.join(cwd, from.rel, to));
  return { name: to, path: `${from.rel}/${to}` };
}

export async function deleteSketch(cwd: string, name: string) {
  await rm((await sketchFile(cwd, name)).abs);
  return { name };
}

// The folders in one, from the home folder on. Hidden ones are left out.
export async function listFolders(asked: string): Promise<FolderList> {
  const home = os.homedir();
  const dir = path.resolve(expandHome(asked || '~'));
  const entries = await readdir(dir, { withFileTypes: true });
  const named = entries.filter((e) => !e.name.startsWith('.') && (e.isDirectory() || e.isSymbolicLink()));
  // A link counts when it leads to a folder.
  const stats = await Promise.all(named.map((e) => stat(path.join(dir, e.name)).catch(() => null)));
  const folders = named.filter((_, i) => stats[i]?.isDirectory()).map((e) => e.name);
  folders.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  return { path: dir, ...(dir !== home && inside(dir, home) && { parent: path.dirname(dir) }), folders };
}

export async function listDir(cwd: string, rel: string) {
  const abs = safeResolve(cwd, rel);
  const entries = await readdir(abs, { withFileTypes: true });
  const items = await Promise.all(
    entries.map(async (e) => ({
      name: e.name,
      path: rel ? `${rel}/${e.name}` : e.name,
      dir:
        e.isDirectory() ||
        (e.isSymbolicLink() && !!(await stat(path.join(abs, e.name)).catch(() => null))?.isDirectory()),
    })),
  );
  const ignored = new Set(
    items.length
      ? (await git(cwd, ['check-ignore', '--', ...items.map((i) => i.path)], [0, 1]).catch(() => '')).split('\n')
      : [],
  );
  return items
    .map((i) => ({
      name: i.name,
      dir: i.dir,
      hidden: HIDDEN.has(i.name) || (ignored.has(i.path) && !i.name.startsWith('.env')),
    }))
    .sort((a, b) =>
      a.dir !== b.dir
        ? a.dir
          ? -1
          : 1
        : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    );
}

// Folders and files that hold keys or login tokens, matched anywhere in the resolved path.
const DENIED = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.netrc',
  '.config/gcloud',
  '.config/gh',
  '.codex/auth.json',
  '.claude/.credentials.json',
  `${MEKK_DIR}/openrouter.json`,
  `${OLD_DIR}/openrouter.json`,
  'openrouter-private',
  '.docker/config.json',
  '.kube',
  '.npmrc',
  '.pypirc',
  '.git-credentials',
];

const real = (p: string) => realpath(p).catch(() => path.resolve(p));

// Whether a resolved path is in the project, so a relative path through a link cannot write elsewhere. A new file
// resolves through the nearest folder that exists.
export async function insideReal(cwd: string, abs: string) {
  const root = await real(cwd);
  let dir = path.dirname(abs);
  while (!existsSync(dir)) dir = path.dirname(dir);
  const at = path.join(await real(dir), path.relative(dir, abs));
  return at.startsWith(`${root}${path.sep}`);
}

// Files the viewer shows: project-relative paths, or absolute paths anywhere. The path is resolved through
// symlinks first and refused if the resolved path passes through a credential folder, so a link into one fails too.
async function viewPath(cwd: string, p: string): Promise<string> {
  p = expandHome(p);
  if (!path.isAbsolute(p)) safeResolve(cwd, p);
  const abs = await real(onDisk(path.resolve(cwd, p)));
  const joined = `/${abs.split(path.sep).join('/')}/`.toLowerCase();
  if (DENIED.some((d) => joined.includes(`/${d}/`))) throw new Error('path is not viewable');
  return abs;
}

const MAX_FILE = 5_000_000;

const IMAGES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  avif: 'image/avif',
};

export async function readImage(cwd: string, rel: string) {
  const type = IMAGES[path.extname(rel).slice(1).toLowerCase()];
  if (!type) throw new Error('not an image');
  const abs = await viewPath(cwd, rel);
  if ((await stat(abs)).size > 50_000_000) throw new Error('image too large');
  return { type, body: await readFile(abs) };
}

async function headBytes(abs: string) {
  const proc = Bun.spawn(['git', 'show', `HEAD:./${path.basename(abs)}`], {
    cwd: path.dirname(abs),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 30_000,
  });
  const [bytes, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), proc.exited]);
  return code === 0 ? Buffer.from(bytes) : Buffer.alloc(0);
}

export async function readFileWithOriginal(cwd: string, rel: string, as?: string | null) {
  const abs = await viewPath(cwd, rel);
  if (IMAGES[path.extname(rel).slice(1).toLowerCase()]) return { path: rel, content: '', original: '', image: true };
  const { size, mtimeMs: mtime } = await stat(abs).catch(() => ({ size: 0, mtimeMs: 0 }));
  if (size > MAX_FILE) throw new Error(`File is ${Math.round(size / 1e6)} MB, too large to show`);
  const head = Buffer.alloc(8192);
  const bytesRead = await open(abs)
    .then((h) => h.read(head, 0, head.length, 0).finally(() => h.close()))
    .then(
      (r) => r.bytesRead,
      () => 0,
    );
  const sniffed = detectEncoding(head.subarray(0, bytesRead));
  const utf16 = sniffed === 'utf16le' || sniffed === 'utf16be';
  if (!utf16 && head.subarray(0, bytesRead).includes(0)) return { path: rel, content: '', original: '', binary: true };
  const bytes = await readFile(abs).catch(() => Buffer.alloc(0));
  const encoding: Encoding = isEncoding(as) ? as : detectEncoding(bytes);
  const content = decodeText(bytes, encoding);
  const original =
    encoding === 'utf8'
      ? await git(path.dirname(abs), ['show', `HEAD:./${path.basename(abs)}`]).catch(() => '')
      : decodeText(await headBytes(abs), encoding);
  return { path: rel, content, original, mtime, encoding };
}

// Saves an edit from the code pane: project files, or Markdown files in a work folder, never through a credential folder.
// With an mtime and no force, a file changed on disk since that read is not written: the result says so.
export async function writeFileText(
  cwd: string,
  rel: string,
  content: string,
  opts: { mtime?: number; force?: boolean; encoding?: string | null } = {},
) {
  const abs = await viewPath(cwd, rel);
  const outside = path.isAbsolute(expandHome(rel))
    ? !(/\.(md|markdown|mdx)$/i.test(abs) && allowedFolder(path.dirname(abs)))
    : !(await insideReal(cwd, abs));
  if (outside) throw new Error('path outside project');
  if (content.length > MAX_FILE) throw new Error('File too large to save');
  const onDisk = () =>
    stat(abs).then(
      (s) => s.mtimeMs,
      () => 0,
    );
  const now = opts.mtime && !opts.force ? await onDisk() : 0;
  if (now && now !== opts.mtime) return { conflict: true as const, mtime: now };
  const bytes = await readFile(abs).catch(() => null);
  const encoding = isEncoding(opts.encoding) ? opts.encoding : bytes ? detectEncoding(bytes) : 'utf8';
  await writeFile(abs, encodeText(content, encoding));
  return { path: rel, size: content.length, mtime: await onDisk() };
}
