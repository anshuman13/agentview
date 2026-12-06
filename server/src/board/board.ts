import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CardAsk, CardInfo, CardSpec, CardTokens } from '../../../shared/board/board.js';
import { isSpecPath, SPEC_DIRS, specTasks } from '../../../shared/build/specTasks.js';

export type BoardDeps = {
  // Every session of a chat: its first and its later ones (after /clear or build tasks).
  groupOf: (id: string) => Promise<string[]>;
  // The build chats a session started.
  spawnedOf: (id: string) => Promise<string[]>;
  tokensByChat: (ids: string[]) => Map<string, CardTokens>;
};

// The sessions a linked chat counts: its own, and those of each build chat any of them started.
export async function sessionsOf(chat: string, d: BoardDeps): Promise<string[]> {
  const own = await d.groupOf(chat);
  const builds = (await Promise.all(own.map((s) => d.spawnedOf(s)))).flat();
  const theirs = (await Promise.all(builds.map((b) => d.groupOf(b)))).flat();
  return [...new Set([...own, ...theirs])];
}

const ZERO: CardTokens = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };

// A spec path inside the repo, or null for a path that is not a spec or leaves the repo.
export function specFile(repo: string, spec: string) {
  if (!path.isAbsolute(repo) || !isSpecPath(spec)) return null;
  const file = path.resolve(repo, spec);
  return file.startsWith(path.resolve(repo) + path.sep) ? file : null;
}

export async function specCounts(repo: string, spec: string): Promise<CardSpec> {
  const file = specFile(repo, spec);
  const text = file ? await readFile(file, 'utf8').catch(() => null) : null;
  if (text == null) return { missing: true };
  const tasks = specTasks(text);
  return { done: tasks.filter((t) => t.done).length, total: tasks.length };
}

// Each card's tokens over its linked chats (a session shared by two chats counts once) and its spec's task boxes.
export async function boardInfo(cards: CardAsk[], d: BoardDeps): Promise<Record<string, CardInfo>> {
  const sessions = await Promise.all(
    cards.map(async (c) => [...new Set((await Promise.all(c.chats.map((x) => sessionsOf(x, d)))).flat())]),
  );
  const totals = d.tokensByChat([...new Set(sessions.flat())]);
  const out: Record<string, CardInfo> = {};
  await Promise.all(
    cards.map(async (c, i) => {
      const tokens = { ...ZERO };
      for (const s of sessions[i]) {
        const t = totals.get(s);
        if (!t) continue;
        tokens.input += t.input;
        tokens.output += t.output;
        tokens.cacheWrite += t.cacheWrite;
        tokens.cacheRead += t.cacheRead;
      }
      out[c.id] = { tokens, ...(c.repo && c.spec && { spec: await specCounts(c.repo, c.spec) }) };
    }),
  );
  return out;
}

// The specs in a repo's spec folders, newest first, as paths from the repo root.
export async function listSpecs(repo: string): Promise<string[]> {
  if (!path.isAbsolute(repo)) return [];
  const found = await Promise.all(
    SPEC_DIRS.map(async (dir) => {
      const names = await readdir(path.join(repo, dir)).catch(() => [] as string[]);
      return Promise.all(
        names
          .filter((n) => /\.(md|markdown|mdx)$/i.test(n))
          .map(async (n) => ({ path: `${dir}/${n}`, at: (await stat(path.join(repo, dir, n))).mtimeMs })),
      );
    }),
  );
  return found
    .flat()
    .sort((a, b) => b.at - a.at)
    .map((f) => f.path);
}
