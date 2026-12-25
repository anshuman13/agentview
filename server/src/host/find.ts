import type { ChatEvent } from '../../../shared/protocol.js';
import { strategyOf } from '../agent/registry.js';
import { pageBefore } from '../session/eventLog.js';
import { isTrimmed } from '../session/events.js';
import { daysOf, findIn, pageAfter, pageAround } from '../session/find.js';
import type { AgentSession } from '../session/session.js';

// Finding in a whole chat. A long one holds only its newest events, so the older ones come from its transcript, which
// is kept for a while: each letter typed and each page asks for them again.
const KEPT_MS = 5 * 60_000;

type Older = { upTo: string; events: Promise<ChatEvent[]>; ends?: Timer };
const older = new Map<AgentSession, Older>();

const readSaved = (id: string) => strategyOf(id).transcripts.read(id);

export async function wholeChat(chat: AgentSession, read = readSaved): Promise<ChatEvent[]> {
  const { events, session } = chat.state;
  if (!session.sessionId || !isTrimmed(events)) return events;
  const first = events[1];
  let kept = older.get(chat);
  if (kept?.upTo !== first.id) {
    clearTimeout(kept?.ends);
    kept = { upTo: first.id, events: read(session.sessionId).then((all) => before(all, first)) };
    older.set(chat, kept);
  }
  clearTimeout(kept.ends);
  kept.ends = setTimeout(() => older.delete(chat), KEPT_MS);
  kept.ends.unref();
  try {
    return [...(await kept.events), ...events.slice(1)];
  } catch (err) {
    if (older.get(chat) === kept) older.delete(chat);
    throw err;
  }
}

// A message of the running chat can have another id in the transcript, so without it its time says where it is.
function before(all: ChatEvent[] | null, first: ChatEvent) {
  if (!all) throw new Error('The older messages of this chat could not be read');
  const same = all.findIndex((e) => e.id === first.id);
  const at = same < 0 ? all.findIndex((e) => e.at >= first.at) : same;
  return at < 0 ? all : all.slice(0, at);
}

export const findInChat = async (chat: AgentSession, query: string) => findIn(await wholeChat(chat), query);

export const chatDays = async (chat: AgentSession, zone?: string) => daysOf(await wholeChat(chat), zone);

export const eventsAround = async (chat: AgentSession, id: string) => pageAround(await wholeChat(chat), id);

export const eventsAfter = async (chat: AgentSession, id: string) => pageAfter(await wholeChat(chat), id);

// A page of what the chat holds, or of what is older than that.
export async function eventsBefore(chat: AgentSession, id: string, limit?: number) {
  const holds = !id || chat.state.events.some((e) => e.id === id);
  return holds ? chat.before(id, limit) : pageBefore(await wholeChat(chat), id, limit);
}
