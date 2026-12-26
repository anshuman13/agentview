import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import { DAY } from '../../../../shared/time.js';
import { STATE_DIR } from '../../config.js';
import { type KeptFile, hashOf, keepFile, putBack, untouched } from './files.js';

// The files of one undo as they were before it. at: when it was last added to.
type Undone = { at: number; dir: string; files: KeptFile[] };

const KEPT_MS = 30 * DAY;
const DIR = path.join(STATE_DIR, 'undone');
const fileOf = (owner: string, id: string) => path.join(DIR, owner, `${id}.json`);

export const tooOld = (at: number) => Date.now() - at > KEPT_MS;

// Copies of files from before their changes were undone, kept for 30 days. The owner is the session of the chat, so
// they go with it. Anything else that discards changes can keep its copies here under an owner of its own.
export const undone = {
  read(owner: string, id: string) {
    const kept = readJsonSync<Undone | null>(fileOf(owner, id), null);
    return kept && !tooOld(kept.at) ? kept : null;
  },

  // Called before `file` changes back. What it returns is called after, with whether it did. A file that is undone in
  // parts keeps its first copy, and one changed in between counts as changed since.
  async keep(owner: string, id: string, dir: string, file: string) {
    const kept = undone.read(owner, id) ?? { at: 0, dir, files: [] };
    const old = kept.files.find((f) => f.path === file);
    const now = old ?? (await keepFile(file));
    const follows = !old || (await hashOf(file)) === old.left;
    const { at } = kept;
    if (!old) kept.files.push(now);
    kept.at = Date.now();
    writeJsonSync(fileOf(owner, id), kept);
    return async (changed: boolean) => {
      if (changed && follows) now.left = await hashOf(file);
      if (!changed) {
        kept.at = at;
        if (!old) kept.files.pop();
      }
      if (kept.files.length) writeJsonSync(fileOf(owner, id), kept);
      else undone.drop(owner, id);
    };
  },

  // The files, from the folder, that are no longer as the undo left them.
  async changed({ dir, files }: Undone) {
    const same = await Promise.all(files.map(untouched));
    return files.filter((_, i) => !same[i]).map((f) => path.relative(dir, f.path));
  },

  // Tells each file that is back. After one that fails the rest can still be brought back.
  async putBack(owner: string, id: string, kept: Undone, back: (file: string) => void) {
    while (kept.files.length) {
      await putBack(kept.files[0]);
      const [file] = kept.files.splice(0, 1);
      back(path.relative(kept.dir, file.path));
      if (kept.files.length) writeJsonSync(fileOf(owner, id), kept);
    }
    undone.drop(owner, id);
  },

  // Brings one file back: whole, or as `part` makes it from the copy, which then stays for what is still undone.
  async redo(owner: string, id: string, kept: Undone, rel: string, part: ((all: string) => string) | null) {
    const file = kept.files.find((f) => path.relative(kept.dir, f.path) === rel);
    if (!file) throw new Error('The copy of this change is gone');
    if (!(await untouched(file))) throw new Error(`Changed since you undid it: ${rel}`);
    if (part) {
      const text = part(Buffer.from(file.data ?? '', 'base64').toString('utf8'));
      await putBack({ ...file, data: Buffer.from(text).toString('base64') });
      file.left = await hashOf(file.path);
    } else {
      await putBack(file);
      kept.files = kept.files.filter((f) => f !== file);
    }
    if (kept.files.length) writeJsonSync(fileOf(owner, id), kept);
    else undone.drop(owner, id);
  },

  drop: (owner: string, id: string) => rmSync(fileOf(owner, id), { force: true }),

  forget(owners: string[]) {
    for (const owner of owners) rmSync(path.join(DIR, owner), { recursive: true, force: true });
  },

  prune() {
    if (!existsSync(DIR)) return;
    for (const f of readdirSync(DIR, { recursive: true, withFileTypes: true })) {
      const file = path.join(f.parentPath, f.name);
      if (f.isFile() && tooOld(statSync(file).mtimeMs)) rmSync(file, { force: true });
    }
  },
};
