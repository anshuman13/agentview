import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readlink, rename, rm, stat, symlink } from 'node:fs/promises';
import path from 'node:path';
import type { Undone } from '../../../shared/protocol.js';
import { readJson, writeJson } from '../../../shared/node/json.js';
import { errText } from '../../../shared/util.js';
import { STATE_DIR } from '../config.js';
import { log } from '../log.js';
import { git, LITERAL } from './history/gitExec.js';
import { insideReal } from './paths.js';

// Copies of what an undo takes away, one folder each: `copy.json` and the files under their number in it. They need no
// git, so an undo in a chat can use them too.
const STORE = path.join(STATE_DIR, 'undone');
const KEEP_MS = 7 * 24 * 60 * 60_000;
const GONE = 'That copy is gone. Mekk keeps copies for 7 days';

// What stands at a path: `none`, `other` for a folder, `link <target>` or `file <x or -> <hash>`.
type State = string;
type Kept = {
  path: string;
  was: State;
  // Missing when the server stopped before the undo was done.
  after?: State;
  // Mode and hash in git's index, null when it is not in there. Missing outside git and for a file in conflict.
  index?: string | null;
  indexAfter?: string | null;
};
type Copy = { id: string; dir: string; at: number; files: Kept[] };

const folder = (id: string) => path.join(STORE, id);
const same = (a?: string | null, b?: string | null) => a !== undefined && a === b;

async function lookAt(abs: string) {
  try {
    return await lstat(abs);
  } catch (err) {
    if (['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) return null;
    throw err;
  }
}

async function hashOf(abs: string) {
  const hash = createHash('sha256');
  for await (const piece of createReadStream(abs)) hash.update(piece as Buffer);
  return hash.digest('hex');
}

// `text` is where the text is read, when that is a copy of the file.
async function stateOf(abs: string, text = abs): Promise<State> {
  const st = await lookAt(abs);
  if (!st) return 'none';
  if (st.isSymbolicLink()) return `link ${await readlink(abs)}`;
  return st.isFile() ? `file ${st.mode & 0o100 ? 'x' : '-'} ${await hashOf(text)}` : 'other';
}

async function indexOf(dir: string, paths: string[]) {
  const out = await git(dir, ['ls-files', '-s', '-z', '--', ...paths], [0], LITERAL).catch(() => null);
  if (out === null) return () => undefined;
  const found = new Map<string, string | undefined>();
  for (const line of out.split('\0').filter(Boolean)) {
    const [entry, file] = [line.slice(0, line.indexOf('\t')), line.slice(line.indexOf('\t') + 1)];
    const [mode, hash, stage] = entry.split(' ');
    found.set(file, stage === '0' ? `${mode} ${hash}` : undefined);
  }
  return (p: string) => (found.has(p) ? found.get(p) : null);
}

async function save(dir: string, paths: string[]): Promise<Copy> {
  const copy: Copy = { id: randomUUID(), dir, at: Date.now(), files: [] };
  try {
    await mkdir(folder(copy.id), { recursive: true, mode: 0o700 });
    const index = await indexOf(dir, paths);
    for (const p of new Set(paths)) {
      const abs = path.resolve(dir, p);
      const kept = path.join(folder(copy.id), String(copy.files.length));
      const isFile = (await lookAt(abs))?.isFile();
      // On one disk this takes no space until the file changes.
      if (isFile) await copyFile(abs, kept, constants.COPYFILE_FICLONE);
      const was = await stateOf(abs, isFile ? kept : abs);
      if (was !== 'other') copy.files.push({ path: p, was, index: index(p) });
    }
    await writeJson(path.join(folder(copy.id), 'copy.json'), copy);
    return copy;
  } catch (err) {
    await rm(folder(copy.id), { recursive: true, force: true }).catch(() => undefined);
    const full = (err as NodeJS.ErrnoException).code === 'ENOSPC';
    throw new Error(`Mekk could not keep a copy, because ${full ? 'the disk has no space left' : errText(err)}`);
  }
}

async function putFile(copy: Copy, f: Kept, n: number) {
  const abs = path.resolve(copy.dir, f.path);
  if (f.was === 'none') return rm(abs, { force: true });
  await mkdir(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${randomUUID()}.tmp`;
  try {
    if (f.was.startsWith('link ')) await symlink(f.was.slice(5), tmp);
    else await copyFile(path.join(folder(copy.id), String(n)), tmp, constants.COPYFILE_FICLONE);
    await rename(tmp, abs);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

// What was staged is staged again, unless the file was staged anew since.
async function putIndex(copy: Copy) {
  const now = await indexOf(
    copy.dir,
    copy.files.map((f) => f.path),
  );
  const back = copy.files.filter((f) => !same(f.index, f.indexAfter) && same(now(f.path), f.indexAfter));
  if (!back.length) return;
  const prefix = (await git(copy.dir, ['rev-parse', '--show-prefix'])).replace(/\n$/, '');
  const lines: string[] = [];
  for (const { path: p, index } of back) {
    const [mode, hash] = index?.split(' ') ?? ['0', '0'.repeat(40)];
    // Git may have cleaned up a text that was only staged.
    const lost = index && (await git(copy.dir, ['cat-file', '-e', hash]).catch(() => null)) === null;
    if (lost) continue;
    lines.push(`${mode} ${hash} 0\t${path.posix.join(prefix, p)}\0`);
  }
  if (lines.length) await git(copy.dir, ['update-index', '-z', '--index-info'], [0], undefined, lines.join(''));
}

async function putBack(copy: Copy) {
  for (const [n, f] of copy.files.entries())
    if ((await stateOf(path.resolve(copy.dir, f.path))) !== f.was) await putFile(copy, f, n);
  await putIndex(copy);
}

async function noteAfter(copy: Copy) {
  const index = await indexOf(
    copy.dir,
    copy.files.map((f) => f.path),
  );
  for (const f of copy.files) {
    f.after = await stateOf(path.resolve(copy.dir, f.path));
    f.indexAfter = index(f.path);
  }
  return copy.files.some((f) => f.after !== f.was || f.indexAfter !== f.index);
}

// `nothing` starts the sentence when no copy can be made.
async function keep(
  dir: string,
  paths: string[],
  undo: () => Promise<unknown>,
  nothing: string,
): Promise<{ undone?: Undone }> {
  await dropOldCopies().catch(() => undefined);
  if (!paths.length) {
    await undo();
    return {};
  }
  const copy = await save(path.resolve(dir), paths).catch((err) => {
    throw new Error(`${nothing}. ${errText(err)}`);
  });
  const drop = () => rm(folder(copy.id), { recursive: true, force: true }).catch(() => undefined);
  try {
    await undo();
  } catch (err) {
    // Half an undo is taken back. When that fails too, the copy stays.
    await noteAfter(copy);
    await putBack(copy);
    await drop();
    throw err;
  }
  if (!(await noteAfter(copy))) {
    await drop();
    return {};
  }
  await writeJson(path.join(folder(copy.id), 'copy.json'), copy);
  return { undone: { id: copy.id, files: copy.files.map((f) => f.path) } };
}

// One at a time, so that two presses never read a file the other is writing.
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = last.then(run, run);
  last = next.catch(() => undefined);
  return next;
}

// Keeps a copy of these files in `dir`, then runs `undo` on them. Without a copy nothing is undone, and both apps offer
// Retry when they read "Nothing was undone".
export const keepingCopy = (dir: string, paths: string[], undo: () => Promise<unknown>) =>
  inTurn(() => keep(dir, paths, undo, 'Nothing was undone'));

async function read(dir: string, id: string) {
  await dropOldCopies();
  const copy = /^[0-9a-f-]{36}$/.test(id)
    ? await readJson<Copy | null>(path.join(folder(id), 'copy.json'), null)
    : null;
  if (copy?.dir !== path.resolve(dir)) throw new Error(GONE);
  return copy;
}

// Puts a copy's files back. Those that changed since are named and nothing is written, until `force`. What stood there is
// kept in a copy of its own, which takes the place of this one, so that this can be undone too.
export const bringBack = (dir: string, id: string, force: boolean) =>
  inTurn(async (): Promise<{ undone?: Undone; changed?: string[] }> => {
    const copy = await read(dir, id);
    const root = await git(copy.dir, ['rev-parse', '--show-toplevel'])
      .then((s) => s.replace(/\n$/, ''))
      .catch(() => copy.dir);
    const changed: string[] = [];
    for (const f of copy.files) {
      const abs = path.resolve(copy.dir, f.path);
      if (!(await insideReal(root, abs))) throw new Error(`${f.path} is outside the project now`);
      const now = await stateOf(abs);
      if (now !== f.after && now !== f.was) changed.push(f.path);
    }
    if (changed.length && !force) return { changed };
    const paths = copy.files.map((f) => f.path);
    const r = await keep(copy.dir, paths, () => putBack(copy), 'Nothing was brought back');
    await rm(folder(id), { recursive: true, force: true });
    return r;
  });

export async function dropOldCopies() {
  for (const id of await readdir(STORE).catch(() => [])) {
    const copy = await readJson<Copy | null>(path.join(folder(id), 'copy.json'), null);
    // One without its list was cut off while it was made.
    const at = copy?.at ?? (await stat(folder(id)).catch(() => null))?.mtimeMs ?? Date.now();
    if (Date.now() - at > KEEP_MS) await rm(folder(id), { recursive: true, force: true });
  }
}

export function startDroppingCopies() {
  const drop = () => void dropOldCopies().catch((err) => log('git', 'could not remove old copies', err));
  drop();
  setInterval(drop, 6 * 60 * 60_000).unref();
}
