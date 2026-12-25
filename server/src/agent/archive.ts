import type { SavedSession } from '../../../shared/protocol.js';
import { listAll, savedChat } from './allChats.js';
import { binChats } from './claude/sessions/bin.js';

// Archives chats of any provider: they only get an entry in the bin, so taking that out brings each one back as it was.
// Returns the ids that have one now. A chat with no saved messages has nothing to archive.
export async function archiveChats(ids: string[], known: SavedSession[] = []) {
  const found = new Map(known.map((s) => [s.sessionId, s]));
  for (const id of ids) {
    const saved = found.get(id) ?? (await savedChat(id).catch(() => null));
    if (saved) found.set(id, saved);
  }
  // A thread of Codex itself is known only by the list.
  if (ids.some((id) => !found.has(id)))
    for (const s of await listAll()) if (!found.has(s.sessionId)) found.set(s.sessionId, s);
  const chats = ids.flatMap((id) => found.get(id) ?? []);
  await binChats(chats);
  return chats.map((s) => s.sessionId);
}
