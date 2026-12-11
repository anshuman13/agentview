import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { HistoryEntry, HistoryKind } from '../../../shared/protocol.js';

export const MAX_ENTRIES = 50;
export const MAX_SNAPSHOT = 1_000_000;
const ROOT = path.join(os.homedir(), '.agentview', 'local-history');

const hash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 16);

// The snapshots of one file: per repo and path, one text file per entry named `<ms>-<kind>`.
export function historyStore(root = ROOT) {
  const dirOf = (repo: string, rel: string) => path.join(root, hash(repo), hash(rel));
  const parse = (name: string): HistoryEntry | null => {
    const m = /^(\d+)-(save|agent)$/.exec(name);
    return m ? { id: name, at: Number(m[1]), kind: m[2] as HistoryKind } : null;
  };

  async function list(repo: string, rel: string): Promise<HistoryEntry[]> {
    const names = await readdir(dirOf(repo, rel)).catch(() => [] as string[]);
    return names
      .map(parse)
      .filter((e): e is HistoryEntry => !!e)
      .sort((a, b) => b.at - a.at);
  }

  const read = async (repo: string, rel: string, id: string) => {
    if (!parse(id)) throw new Error('Unknown history entry');
    return { text: await readFile(path.join(dirOf(repo, rel), id), 'utf8') };
  };

  // Keeps the text unless it is too large or the same as the newest entry; the oldest go past the cap.
  async function keep(repo: string, rel: string, text: string, kind: HistoryKind, at = Date.now()) {
    if (text.length > MAX_SNAPSHOT) return { kept: false };
    const entries = await list(repo, rel);
    if (entries[0] && (await read(repo, rel, entries[0].id)).text === text) return { kept: false };
    const dir = dirOf(repo, rel);
    await mkdir(dir, { recursive: true });
    const stamp = Math.max(at, (entries[0]?.at ?? 0) + 1);
    await writeFile(path.join(dir, `${stamp}-${kind}`), text, 'utf8');
    for (const old of entries.slice(MAX_ENTRIES - 1)) await rm(path.join(dir, old.id), { force: true });
    return { kept: true };
  }

  const remove = async (repo: string, rel: string, id: string) => {
    if (!parse(id)) throw new Error('Unknown history entry');
    await rm(path.join(dirOf(repo, rel), id), { force: true });
    return { ok: true };
  };

  return { list, read, keep, remove };
}

export const localHistory = historyStore();
