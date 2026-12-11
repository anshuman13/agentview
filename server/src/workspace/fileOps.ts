import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { insideReal } from './files.js';
import { safeResolve } from './paths.js';

// A project-relative path the Explorer may change: inside the project through links, never the root or .git.
async function projectPath(cwd: string, rel: string) {
  const abs = safeResolve(cwd, rel);
  if (abs === path.resolve(cwd) || !(await insideReal(cwd, abs))) throw new Error('path outside project');
  if (path.relative(cwd, abs).split(path.sep)[0] === '.git') throw new Error('path is inside .git');
  return abs;
}

const refuseTaken = (abs: string) => {
  if (existsSync(abs)) throw new Error(`${path.basename(abs)} already exists`);
};

export async function createPath(cwd: string, rel: string, dir: boolean) {
  const abs = await projectPath(cwd, rel);
  refuseTaken(abs);
  if (dir) await mkdir(abs, { recursive: true });
  else {
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, '', { flag: 'wx' });
  }
  return { path: path.relative(cwd, abs) };
}

export async function renamePath(cwd: string, from: string, to: string) {
  const src = await projectPath(cwd, from);
  const dst = await projectPath(cwd, to);
  if (!existsSync(src)) throw new Error(`${from} does not exist`);
  refuseTaken(dst);
  await mkdir(path.dirname(dst), { recursive: true });
  await rename(src, dst);
  return { path: path.relative(cwd, dst) };
}

// Moves the path to the Trash folder when there is one, with a suffix when the name is taken there; deletes it
// otherwise.
export async function deletePath(cwd: string, rel: string, trash = path.join(os.homedir(), '.Trash')) {
  const abs = await projectPath(cwd, rel);
  if (!existsSync(abs)) throw new Error(`${rel} does not exist`);
  if (existsSync(trash)) {
    const ext = path.extname(abs);
    const base = path.basename(abs, ext);
    let at = path.join(trash, path.basename(abs));
    for (let n = 2; existsSync(at); n++) at = path.join(trash, `${base} ${n}${ext}`);
    const moved = await rename(abs, at).then(
      () => true,
      () => false,
    );
    if (moved) return { trashed: true };
  }
  await rm(abs, { recursive: true });
  return { trashed: false };
}
