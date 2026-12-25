import { ARCHIVE_MS } from '../../../../../shared/protocol.js';
import { binnedIds, restoredAt } from './bin.js';
import { log } from '../../../log.js';
import { listPins } from './pins.js';
import { listAll } from '../../allChats.js';
import { archiveChats } from '../../archive.js';
import { codexSessions } from '../../codex/threads.js';
import { listLinks } from '../../subChats.js';
import { listSpawned } from '../../spawned.js';
import { rootOf, type SubLinks } from '../../../../../shared/chat/subChats.js';
import type { SpawnLink } from '../../../../../shared/protocol.js';

type Chat = { sessionId: string; lastModified: number; cwd?: string };

// Sessions of chats idle for ARCHIVE_MS, going by the latest activity of each row (a chat's sub-chats and the builds it
// started), where no session is kept. The latest row of each folder stays, so a repo never empties on its own.
export const idleChats = (
  list: Chat[],
  keep: Set<string>,
  links: SubLinks = {},
  now = Date.now(),
  spawned: Record<string, SpawnLink> = {},
) => {
  const groups = new Map<string, Chat[]>();
  for (const x of list) {
    const own = rootOf(links, x.sessionId);
    const root = spawned[own] ? rootOf(links, spawned[own].parent) : own;
    groups.set(root, [...(groups.get(root) ?? []), x]);
  }
  const last = (g: Chat[]) => Math.max(...g.map((x) => x.lastModified));
  const latest = new Map<string, [string, number]>();
  for (const [root, g] of groups) {
    const cwd = g.find((x) => x.sessionId === root)?.cwd ?? g[0].cwd ?? '';
    const best = latest.get(cwd);
    if (!best || last(g) > best[1]) latest.set(cwd, [root, last(g)]);
  }
  const newest = new Set([...latest.values()].map(([root]) => root));
  return [...groups]
    .filter(
      ([root, g]) =>
        !newest.has(root) && !keep.has(root) && !g.some((x) => keep.has(x.sessionId)) && now - last(g) > ARCHIVE_MS,
    )
    .flatMap(([, g]) => g.map((x) => x.sessionId));
};

export async function archivePass(busy: Set<string>, close: (sessionId: string) => Promise<void>, now = Date.now()) {
  const [all, threads, pins, binned, links, spawned, restored] = await Promise.all([
    listAll(),
    codexSessions(),
    listPins(),
    binnedIds(),
    listLinks(),
    listSpawned(),
    restoredAt(),
  ]);
  // Codex also lists the threads that Mekk never ran. Those stay as they are.
  const ours = new Set(threads.map((x) => x.sessionId));
  const list = all.filter((x) => x.provider !== 'codex' || ours.has(x.sessionId));
  // The week of a chat you took back begins that day.
  const used = list.map((x) => ({ ...x, lastModified: Math.max(x.lastModified, restored[x.sessionId] ?? 0) }));
  for (const id of idleChats(used, new Set([...busy, ...pins, ...binned]), links, now, spawned)) {
    await close(id);
    await archiveChats([id], list);
  }
}

// clean: deletes the chats that were archived for a week.
export function startAutoArchive(
  busy: () => Set<string>,
  close: (sessionId: string) => Promise<void>,
  clean: () => void,
) {
  let running = false;
  const pass = () => {
    if (running) return;
    running = true;
    void archivePass(busy(), close)
      .catch((e) => log('auto-archive', 'failed', e))
      .finally(() => {
        running = false;
        clean();
      });
  };
  setTimeout(pass, 60_000).unref();
  setInterval(pass, 60 * 60_000).unref();
}
