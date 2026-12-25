import { randomUUID } from 'node:crypto';
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// The files of the chats: what you attached and the pictures of the page you had open.
export const PASTES = path.join(os.homedir(), '.mekk', 'pastes');
const PASTE_TTL = 7 * 24 * 60 * 60_000;

async function prunePastes(dir: string) {
  const cutoff = Date.now() - PASTE_TTL;
  for (const f of await readdir(dir)) {
    const file = path.join(dir, f);
    if ((await stat(file)).mtimeMs < cutoff) await unlink(file);
  }
}

// With `keep` the file stays: only the chats' folder is cleared.
export async function keepPaste(body: Uint8Array, name: string, dir = PASTES, keep = false) {
  await mkdir(dir, { recursive: true });
  const safe =
    path
      .basename(name)
      .replace(/[^\w.-]+/g, '-')
      .slice(-80) || 'file';
  const file = path.join(
    dir,
    `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${randomUUID().slice(0, 6)}-${safe}`,
  );
  await writeFile(file, body);
  if (!keep) void prunePastes(dir).catch(() => undefined);
  return file;
}
