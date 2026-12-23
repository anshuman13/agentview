import { existsSync } from 'node:fs';
import type { SavedSession } from '../../../shared/protocol.js';
import { askCwd } from '../../../shared/workspace/mekk.js';
import { provider, providerIds, strategyOf } from './registry.js';
import type { OtherChat } from './claude/sessions/search.js';
import type { MessageHit, Transcripts } from './types.js';

const moved = <T extends SavedSession>(s: T): T => ({ ...s, cwd: askCwd(s.cwd) });

export const transcriptStores = (): Transcripts[] => [...new Set(providerIds().map((id) => provider(id).transcripts))];

export async function searchAll(words: string[], max = 50, stores = transcriptStores()): Promise<MessageHit[]> {
  if (!words.length) return [];
  const hits = (await Promise.all(stores.map((t) => t.search(words, max).catch(() => [] as MessageHit[])))).flat();
  hits.sort((a, b) => b.at.localeCompare(a.at));
  const per = new Map<string, number>();
  return hits
    .filter((h) => {
      const n = (per.get(h.sessionId) ?? 0) + 1;
      per.set(h.sessionId, n);
      return n <= 3;
    })
    .slice(0, max);
}

export async function listAll(stores = transcriptStores()): Promise<SavedSession[]> {
  const seen = new Set<string>();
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
