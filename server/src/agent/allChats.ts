import { existsSync } from 'node:fs';
import { rootOf, type SubLinks } from '../../../shared/chat/subChats.js';
import type { BinnedSession, SavedSession } from '../../../shared/protocol.js';
import { askCwd } from '../../../shared/workspace/mekk.js';
import { provider, providerIds, strategyOf } from './registry.js';
import { taskSessions } from './taskSessions.js';
import type { OtherChat } from './claude/sessions/search.js';
import { newestHits, plainLine } from './transcriptText.js';
import type { MessageHit, Transcripts } from './types.js';

const moved = <T extends SavedSession>(s: T): T => ({ ...s, cwd: askCwd(s.cwd) });

export const transcriptStores = (): Transcripts[] => [...new Set(providerIds().map((id) => provider(id).transcripts))];

export async function searchAll(words: string[], max = 50, stores = transcriptStores()): Promise<MessageHit[]> {
  if (!words.length) return [];
  const hits = (await Promise.all(stores.map((t) => t.search(words, max).catch(() => [] as MessageHit[])))).flat();
  return newestHits(hits, max);
}

// Enough for the newest hit of every chat, also for a word that is in all of them.
export const EVERY_CHAT = 10_000;

// The newest hit of each chat, with the chat it is in. A chat split by /clear is one chat.
export function hitChats(hits: MessageHit[], list: SavedSession[], bin: BinnedSession[], links: SubLinks) {
  const archived = new Map(bin.map((b) => [b.sessionId, b]));
  const byId = new Map(list.map((x) => [x.sessionId, x]));
  const seen = new Set<string>();
  return hits.flatMap((h) => {
    const old = archived.get(h.sessionId);
    const chat = old ?? byId.get(h.sessionId);
    const row = rootOf(links, h.sessionId);
    if (!chat || seen.has(row)) return [];
    seen.add(row);
    const parent = links[h.sessionId] && { parentId: row };
    return [
      {
        ...h,
        text: plainLine(h.text),
        title: chat.title,
        cwd: chat.cwd ?? '',
        ...parent,
        ...(old && { archived: true }),
      },
    ];
  });
}

// The archived chats, each once: its sessions after a /clear are part of it, and it was used when the last of them was.
export function binRows(bin: BinnedSession[], links: SubLinks): BinnedSession[] {
  const ids = new Set(bin.map((b) => b.sessionId));
  const rows = new Map<string, BinnedSession>();
  const rowId = (b: BinnedSession) => {
    const root = rootOf(links, b.sessionId);
    return ids.has(root) ? root : b.sessionId;
  };
  for (const b of bin) if (rowId(b) === b.sessionId) rows.set(b.sessionId, { ...b });
  for (const b of bin) {
    const row = rows.get(rowId(b));
    if (!row || row.sessionId === b.sessionId) continue;
    row.lastModified = Math.max(row.lastModified, b.lastModified);
    if (b.failed) row.failed ??= b.failed;
    if (b.unmerged) row.unmerged = true;
  }
  return [...rows.values()];
}

export async function listAll(stores = transcriptStores()): Promise<SavedSession[]> {
  const seen = new Set(Object.keys(await taskSessions()));
  return (await Promise.all(stores.map((t) => t.list().catch(() => [] as SavedSession[]))))
    .flat()
    .filter((s) => !seen.has(s.sessionId) && !!seen.add(s.sessionId))
    .map(moved);
}

export async function otherChats(
  words: string[],
  stores = transcriptStores().filter((t) => t !== provider('claude').transcripts),
): Promise<OtherChat[]> {
  const hits = await searchAll(words, 200, stores);
  if (!hits.length) return [];
  const byId = new Map((await listAll(stores)).map((s) => [s.sessionId, s]));
  const chats = new Map<string, OtherChat>();
  for (const h of hits) {
    const s = byId.get(h.sessionId);
    const c = chats.get(h.sessionId) ?? { sessionId: h.sessionId, cwd: s?.cwd ?? '', title: s?.title ?? '', hits: [] };
    c.hits.push(h);
    chats.set(h.sessionId, c);
  }
  return [...chats.values()];
}

export async function savedChat(id: string, stores = [strategyOf(id).transcripts]) {
  for (const t of stores) {
    const s = await t.info(id).catch(() => null);
    if (s) return moved(s);
  }
  return null;
}

export async function renameChat(id: string, title: string, stores = [strategyOf(id).transcripts]) {
  for (const t of stores) if (await t.rename(id, title)) return true;
  return false;
}

export async function searchChats(query: string, cwd: string, self: string | null) {
  const { searchChats: rank } = await import('./claude/sessions/search.js');
  return rank(query, cwd, self, { others: otherChats });
}

// Marks each chat whose folder no longer exists, so lists say "Folder missing" and it opens read-only.
export function markMissing<T extends { cwd?: string }>(list: T[]): (T & { missing?: boolean })[] {
  const gone = new Map<string, boolean>();
  const isGone = (cwd: string) => {
    if (!gone.has(cwd)) gone.set(cwd, Boolean(cwd) && !existsSync(cwd));
    return gone.get(cwd);
  };
  return list.map((s) => (isGone(s.cwd ?? '') ? { ...s, missing: true } : s));
}
