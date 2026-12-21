import { existsSync } from 'node:fs';
import type { SavedSession } from '../../../shared/protocol.js';
import { provider, providerIds, strategyOf } from './registry.js';
import type { OtherChat } from './claude/sessions/search.js';
import type { MessageHit, Transcripts } from './types.js';

// Each transcript store once: Claude and OpenRouter share one.
export const transcriptStores = (): Transcripts[] => [...new Set(providerIds().map((id) => provider(id).transcripts))];

// Prompts and replies from every provider holding every word, newest first, at most 3 per chat.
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

// Saved chats of every provider, each session once.
export async function listAll(stores = transcriptStores()): Promise<SavedSession[]> {
  const seen = new Set<string>();
  return (await Promise.all(stores.map((t) => t.list().catch(() => [] as SavedSession[]))))
    .flat()
    .filter((s) => !seen.has(s.sessionId) && !!seen.add(s.sessionId));
}

// Chats outside the Claude store holding every word, for the chat_search tool, which indexes Claude chats itself.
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

// A saved chat from whichever provider has it.
export async function savedChat(id: string, stores = [strategyOf(id).transcripts]) {
  for (const t of stores) {
    const s = await t.info(id).catch(() => null);
    if (s) return s;
  }
  return null;
}

// Renames a saved chat in whichever provider has it; false when none does.
export async function renameChat(id: string, title: string, stores = [strategyOf(id).transcripts]) {
  for (const t of stores) if (await t.rename(id, title)) return true;
  return false;
}

// Past chats of every provider for the chat_search tool, as a text block for the agent.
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
