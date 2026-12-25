import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BackPoint } from '../agent/types.js';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import { STATE_DIR } from '../config.js';

// A file as it was before the chat went back, null when it was not there. left: a hash of what going back made of it.
export type KeptFile = { path: string; data: string | null; mode?: number; left?: string | null };
// A chat that went back and has not gone on from there: the message, when it was sent, and what Undo needs.
export type WentBack = { point: BackPoint; text: string; at: number; id: string; files: KeptFile[] };

const DIR = path.join(STATE_DIR, 'back');
const fileOf = (session: string) => path.join(DIR, `${session}.json`);

export const backStore = {
  read: (session: string) => readJsonSync<WentBack | null>(fileOf(session), null),
  keep: (session: string, kept: WentBack) => writeJsonSync(fileOf(session), kept),
  forget: (sessions: string[]) => {
    for (const s of sessions) rmSync(fileOf(s), { force: true });
  },
};

// Null for a file that is not there. One that can't be read throws, since Undo could not bring it back.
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

// Whether the file is as going back left it, or as Undo makes it.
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
