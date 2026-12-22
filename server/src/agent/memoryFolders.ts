import path from 'node:path';
import { realpath, stat } from 'node:fs/promises';
import type { MemoryFile, MemoryFolder } from '../../../shared/protocol.js';
import { listAll } from './allChats.js';
import { isMemoryPath, MAX } from './memory.js';
import { provider, providerIds } from './registry.js';
import type { ProviderStrategy } from './types.js';

type Store = Pick<ProviderStrategy, 'memory' | 'memoryDirs' | 'memoryFolders'>;

const stores = (): Store[] => providerIds().map((id) => provider(id));
const isDir = (p: string) =>
  stat(p).then(
    (s) => s.isDirectory(),
    () => false,
  );

// Every folder on this Mac that a chat ran in: those of the open and saved chats, and those with memory files.
export async function chatFolders(open: string[], from = stores(), chats = listAll): Promise<string[]> {
  const [saved, ...kept] = await Promise.all([chats(), ...from.map((s) => s.memoryFolders())]);
  const all = new Set([...open, ...saved.map((c) => c.cwd ?? ''), ...kept.flat()]);
  const there = await Promise.all([...all].map(async (f) => path.isAbsolute(f) && (await isDir(f))));
  return [...all].filter((_, i) => there[i]);
}

// What any agent reads in the folder: its rules, the global instructions and its memory files, each file once.
export async function folderMemory(folder: string, from = stores()): Promise<MemoryFile[]> {
  const root = await realpath(folder);
  const own = ['CLAUDE.md', 'AGENTS.md'].map((n) => path.join(folder, n));
  const seen = new Map<string, MemoryFile>();
  for (const f of (await Promise.all(from.map((s) => s.memory(folder)))).flat()) {
    const real = await realpath(f.path).catch(() => null);
    if (!real || seen.has(real)) continue;
    // A rule file that links out of the folder is shown, not edited.
    const inside = real.startsWith(`${root}${path.sep}`);
    seen.set(real, own.includes(f.path) ? { ...f, rules: true, editable: inside && f.text.length <= MAX } : f);
  }
  return [...seen.values()];
}

export const folderDirs = (folder: string, from = stores()) => from.flatMap((s) => s.memoryDirs(folder));

export async function memoryFolders(folders: string[], from = stores()): Promise<MemoryFolder[]> {
  const list = await Promise.all(
    folders.map(async (folder) => ({
      path: folder,
      files: (await folderMemory(folder, from))
        .filter((f) => f.rules || isMemoryPath(f.path))
        .map(({ path: file, name, description }) => ({ path: file, name, description })),
    })),
  );
  return list.filter((f) => f.files.length);
}
