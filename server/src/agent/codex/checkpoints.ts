import { readFileSync, rmSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import { fileDiff } from '../../../../shared/text/lineDiff.js';
import { STATE_DIR } from '../../config.js';
import { log } from '../../log.js';
import type { FileUpdateChange } from './protocol.js';

export const SHELL_NOTE = 'Edits made by shell commands are not tracked and stay as they are.';

// null for a file that did not exist.
type Files = Record<string, string | null>;

const dirOf = (thread: string) => path.join(STATE_DIR, 'codex-files', thread);
const fileOf = (thread: string, turn: string) => path.join(dirOf(thread), `${turn}.json`);

export const forgetCheckpoints = (thread: string) => rm(dirOf(thread), { recursive: true, force: true });

// A copied thread has the same turns.
export const copyCheckpoints = (from: string, to: string) =>
  cp(dirOf(from), dirOf(to), { recursive: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') log('codex', 'could not copy the files to go back to', err);
  });

// Each turn's files as they were before it first changed them, on disk so a restart keeps them.
export class Checkpoints {
  private now: { file: string; files: Files } | null = null;

  begin(thread: string, turn: string) {
    const file = fileOf(thread, turn);
    if (this.now?.file === file) return;
    this.now = { file, files: readJsonSync<Files>(file, {}) };
    this.save();
  }

  keep(cwd: string, changes: FileUpdateChange[]) {
    if (!this.now) return;
    const { files } = this.now;
    const paths = changes.flatMap((c) => [
      c.path,
      ...(c.kind.type === 'update' && c.kind.move_path ? [c.kind.move_path] : []),
    ]);
    const fresh = paths.map((f) => path.resolve(cwd, f)).filter((p) => !(p in files));
    if (!fresh.length) return;
    for (const p of fresh) files[p] = read(p);
    this.save();
  }

  // A turn that is not saved can't be gone back over, which is better than leaving out a file.
  private save() {
    if (!this.now) return;
    const { file, files } = this.now;
    try {
      writeJsonSync(file, files);
    } catch (err) {
      log('codex', 'could not keep the files to go back to', err);
      rmSync(file, { force: true });
      this.now = null;
    }
  }

  // Puts the files back to before the first of these turns, which follow each other.
  async rewind(thread: string, turns: string[], dryRun = false) {
    const before = new Map<string, string | null>();
    for (const turn of turns) {
      const files = readJsonSync<Files | null>(fileOf(thread, turn), null);
      if (!files) return { canRewind: false, error: 'the files from before that message were not kept' };
      for (const [f, c] of Object.entries(files)) if (!before.has(f)) before.set(f, c);
    }
    let insertions = 0;
    let deletions = 0;
    for (const [f, prior] of before) {
      const now = await readFile(f, 'utf8').catch(() => null);
      for (const [mark] of fileDiff(prior ?? '', now ?? '')) {
        if (mark === '+') insertions++;
        else if (mark === '-') deletions++;
      }
      if (dryRun) continue;
      if (prior === null) await rm(f, { force: true });
      else {
        await mkdir(path.dirname(f), { recursive: true });
        await writeFile(f, prior);
      }
    }
    return { canRewind: true, filesChanged: [...before.keys()], insertions, deletions, note: SHELL_NOTE };
  }
}

function read(file: string) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}
