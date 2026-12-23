import { Database } from 'bun:sqlite';
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HubFile } from '../../../shared/workspace/backups.js';
import { send, type Routes } from './http.js';
import { ASSISTANT_DIR } from '../config.js';

// Left out of the state folder: what can be made again, other Macs' copies, and live databases (copied on their own).
// push.json, with its temp and set-aside copies, holds the phone's push address and keys.
const SKIP_DIRS = new Set(['chrome', 'logs', 'assistant', 'hub-backup', 'mini-backups', 'backups']);
const SKIP_FILES = /\.(db|db-wal|db-shm|sock|log)$|\/push\.json/;

export type Roots = { home: string; state: string; assistant: string };

const ROOTS: Roots = { home: os.homedir(), state: path.join(os.homedir(), '.mekk'), assistant: ASSISTANT_DIR };

// Reads every database whole into memory, never as a live file. A missing hub database is an error: opening it would
// make an empty one, and the backup would look fine.
function databases({ state, assistant }: Roots) {
  const hub = path.join(assistant, 'assistant.db');
  if (!existsSync(hub)) throw new Error(`no hub database at ${hub}`);
  const others = readdirSync(state)
    .filter((n) => n.endsWith('.db') && n !== 'assistant.db')
    .map((n) => path.join(state, n));
  return [hub, ...others].flatMap((file) => {
    if (!lstatSync(file).size) return [];
    const db = new Database(file);
    try {
      const data = db.serialize();
      // The header says WAL, but the copy has no -wal file beside it.
      data[18] = data[19] = 1;
      return [{ name: `databases/${path.basename(file, '.db')}.sqlite`, data }];
    } finally {
      db.close();
    }
  });
}

// Lists what a backup of this Mac holds, with the content of each file.
export function hubFiles(roots = ROOTS) {
  const found = new Map<string, { body: Blob & { name?: string }; file: HubFile }>();
  const add = (real: string, name: string, skip: (n: string) => boolean = () => false) => {
    const st = lstatSync(real, { throwIfNoEntry: false });
    if (st?.isDirectory()) {
      for (const n of readdirSync(real)) if (!skip(n)) add(path.join(real, n), `${name}/${n}`);
    } else if (st?.isFile() && !(name.startsWith('state/') && SKIP_FILES.test(name)))
      found.set(name, { body: Bun.file(real), file: { path: name, size: st.size, mtime: st.mtimeMs } });
  };
  for (const { name, data } of databases(roots))
    found.set(name, {
      body: new Blob([new Uint8Array(data)]),
      file: { path: name, size: data.length, mtime: Date.now() },
    });
  add(roots.state, 'state', (n) => SKIP_DIRS.has(n));
  for (const d of readdirSync(roots.home, { withFileTypes: true }))
    if (d.isDirectory() && d.name.startsWith('.claude'))
      add(path.join(roots.home, d.name, 'projects'), `home/${d.name}/projects`);
  add(path.join(roots.home, '.codex/sessions'), 'home/.codex/sessions');
  add(path.join(roots.home, '.mekk-last.json'), 'home/.mekk-last.json');
  return found;
}

let listed: ReturnType<typeof hubFiles> = new Map();

// The Mac that keeps the backup asks for the list once a day, then for each file that changed. Only a listed file is
// served.
export const backupRoutes: Routes = {
  'GET /backups': ({ res }) => {
    listed = hubFiles();
    send(res, 200, { files: [...listed.values()].map((f) => f.file) });
  },
  'GET /backups/file': async ({ res, url }) => {
    const name = url.searchParams.get('path') ?? '';
    const body = listed.get(name)?.body;
    if (!(body && (name.startsWith('databases/') || (await Bun.file(body.name ?? '').exists()))))
      return send(res, 404, { error: 'No such file in the backup' });
    // A database is held in memory, so it goes once it is fetched.
    if (name.startsWith('databases/')) listed.delete(name);
    res.file(body);
  },
};
