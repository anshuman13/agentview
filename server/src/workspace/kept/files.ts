import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

// A file as it was before Mekk changed it, null when it was not there. left: a hash of what the change made of it.
export type KeptFile = { path: string; data: string | null; mode?: number; left?: string | null };

// Null for a file that is not there. One that can't be read throws, since it could not be brought back.
const read = (file: string) =>
  readFile(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });

const hash = (data: Buffer | null) => data && createHash('sha256').update(data).digest('hex');

export const hashOf = async (file: string) => hash(await read(file));

export async function keepFile(file: string): Promise<KeptFile> {
  const data = await read(file);
  if (!data) return { path: file, data: null };
  return { path: file, data: data.toString('base64'), mode: (await stat(file)).mode & 0o777 };
}

const bytes = (f: KeptFile) => (f.data === null ? null : Buffer.from(f.data, 'base64'));

// Whether the file is as the change left it, or already as it was before.
export async function untouched(f: KeptFile) {
  const now = await hashOf(f.path);
  return now === f.left || now === hash(bytes(f));
}

export async function putBack(f: KeptFile) {
  const data = bytes(f);
  if (!data) return rm(f.path, { force: true });
  await mkdir(path.dirname(f.path), { recursive: true });
  await writeFile(f.path, data);
  if (f.mode !== undefined) await chmod(f.path, f.mode);
}
