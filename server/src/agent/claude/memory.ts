import path from 'node:path';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { CLAUDE_DIR } from './sessions/history.js';
import { configDir } from './accounts.js';
import type { MemoryFile } from '../../../../shared/protocol.js';
import { readMemory } from '../memory.js';

const accountDirs = (dirs: Array<string | undefined>) => [...new Set(dirs.filter((d): d is string => !!d))];
const ACCOUNTS = () => [CLAUDE_DIR, configDir('alt'), configDir('alt2')];

// The repo's instruction file: CLAUDE.md when it has one, else AGENTS.md, which Claude Code and Codex both read.
export const repoFile = (cwd: string) =>
  path.join(cwd, existsSync(path.join(cwd, 'CLAUDE.md')) ? 'CLAUDE.md' : 'AGENTS.md');

// The files Claude reads as instructions: the repo's, then each account's own CLAUDE.md.
export const claudeInstructionFiles = (cwd: string, dirs = ACCOUNTS()) => [
  repoFile(cwd),
  ...accountDirs(dirs).map((d) => path.join(d, 'CLAUDE.md')),
];

const slugOf = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
const memoryDir = (account: string, cwd: string) => path.join(account, 'projects', slugOf(cwd), 'memory');

export const memoryDirs = (cwd: string, dirs = ACCOUNTS()) => accountDirs(dirs).map((d) => memoryDir(d, cwd));

// The repo's instruction file, then each account's own CLAUDE.md and its memory files for this folder, like Windsurf's memories panel.
export async function chatMemory(cwd: string, dirs = ACCOUNTS()): Promise<MemoryFile[]> {
  const files = [repoFile(cwd)];
  for (const dir of accountDirs(dirs)) {
    const mem = memoryDir(dir, cwd);
    const names = (await readdir(mem).catch(() => []))
      .filter((n) => n.endsWith('.md'))
      .sort((a, b) => Number(b === 'MEMORY.md') - Number(a === 'MEMORY.md') || a.localeCompare(b));
    files.push(path.join(dir, 'CLAUDE.md'), ...names.map((n) => path.join(mem, n)));
  }
  return readMemory(files);
}

// The folders under `dir` that Claude names `slug`. A slug keeps only letters and digits, so the folder is looked up on disk.
async function foldersOf(slug: string, dir: string): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const found = await Promise.all(
    names.map(async (n) => {
      const at = path.join(dir, n);
      const own = slugOf(at);
      if (own === slug) return [at];
      return slug.startsWith(`${own}-`) ? foldersOf(slug, at) : [];
    }),
  );
  return found.flat();
}

// The folders on this Mac that an account has memory files for. Claude deletes old chats and keeps their memory.
export async function memoryFolders(dirs = ACCOUNTS(), top = '/'): Promise<string[]> {
  const slugs = new Set<string>();
  for (const dir of accountDirs(dirs)) {
    const projects = path.join(dir, 'projects');
    for (const slug of await readdir(projects).catch(() => [])) {
      const names = await readdir(path.join(projects, slug, 'memory')).catch(() => []);
      if (names.some((n) => n.endsWith('.md'))) slugs.add(slug);
    }
  }
  return (await Promise.all([...slugs].map((s) => foldersOf(s, top)))).flat();
}
