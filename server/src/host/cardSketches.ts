import { savedChat } from '../agent/allChats.js';
import { groupOf } from '../agent/subChats.js';
import { SketchDraws } from '../board/draw.js';
import { repoKey } from '../integrations/github.js';
import { newChat, openSaved } from './chats.js';
import { runs } from './listing.js';
import { broadcast, bySession, hub, live } from './state.js';

// The chat of a task draws its sketches when it is in the design's project, can write and runs no build.
async function openToDraw(id: string, cwd: string) {
  const sessions = await groupOf(id);
  if (runs.list().some((r) => r.kind === 'build' && r.state !== 'done' && sessions.includes(r.sessionId))) return null;
  const saved = await savedChat(id);
  if (!saved?.cwd || repoKey(saved.cwd) !== repoKey(cwd)) return null;
  const chat = await openSaved(id);
  return chat.state.session.readOnly ? null : chat;
}

export const sketchDraws = new SketchDraws({
  open: openToDraw,
  make: async (cwd, title) => {
    const chat = await newChat(cwd, undefined);
    chat.title = title;
    return chat;
  },
  live: (id) => live.get(id)?.chat,
  // A chat that went on in a later session is found by its first one.
  bySession: (id) => bySession(id) ?? [...live.values()].map((l) => l.chat).find((c) => c.firstSession === id),
  tell: (m) => broadcast(m),
});

hub.chatClosed = (chat) => sketchDraws.closed(chat.id);
