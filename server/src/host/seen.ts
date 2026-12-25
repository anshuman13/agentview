import { isUnseen, markStarted, markTurnEnd, readMarks, rowMark, type Marks } from '../agent/claude/sessions/seen.js';
import { listMutes } from '../agent/mutes.js';
import { listPins } from '../agent/claude/sessions/pins.js';
import { rootOf as rootIn, type SubLinks } from '../../../shared/chat/subChats.js';
import type { ServerMessage } from '../../../shared/protocol.js';
import { listLinks, rootOf } from '../agent/subChats.js';
import type { AgentSession } from '../session/session.js';
import { broadcast } from './state.js';

// The marks and sub-chat links as last read, since the live list is built without waiting.
let marks: Marks = { seen: {}, ends: {} };
let links: SubLinks = {};

export async function refreshMarks() {
  [marks, links] = await Promise.all([readMarks(), listLinks()]);
}

const rowOf = (chat: AgentSession) => rootIn(links, chat.state.session.sessionId ?? '');

export const unseenChat = (chat: AgentSession) => isUnseen(marks, rowOf(chat));
export const endedFailed = (sessionId: string) => Boolean(marks.ends[rootIn(links, sessionId)]?.failed);

// Tells every client a row's mark, as a closed chat is not in the live list.
export async function sendMark(row: string) {
  await refreshMarks();
  const { unseen = false, failed = false } = rowMark(marks, row);
  broadcast({ type: 'seen', sessionId: row, unseen, failed });
}

// Tells every client which chats are pinned and which are muted.
export async function sendPins() {
  const [pins, mutes] = await Promise.all([listPins(), listMutes()]);
  broadcast({ type: 'pins', pins, mutes });
}

const running = new WeakSet<AgentSession>();
// Chats you wrote in that have no session id yet.
const started = new WeakSet<AgentSession>();

async function noteStart(chat: AgentSession, sessionId: string) {
  started.delete(chat);
  if (marks.seen[rowOf(chat)] !== undefined) return;
  await markStarted(await rootOf(sessionId));
  await refreshMarks();
}

export async function noteEnd(sessionId: string, failed: boolean) {
  const at = Date.now();
  const row = await rootOf(sessionId);
  await markTurnEnd(row, { at, ...(failed && { failed: true }) });
  await sendMark(row);
}

// Follows a chat's messages for its first prompt and the end of each turn. A scheduled job starts without you, so it
// gets no entry. Resolves true when the live list has to be sent again.
export async function noteSeen(chat: AgentSession, m: ServerMessage) {
  if (m.type === 'event' && m.event.kind === 'user' && !chat.driver.unattended) started.add(chat);
  const { sessionId } = chat.state.session;
  const ended = m.type === 'session' && !chat.state.session.running && running.delete(chat);
  if (chat.state.session.running) running.add(chat);
  if (!sessionId) return false;
  if (started.has(chat)) await noteStart(chat, sessionId);
  if (ended) await noteEnd(sessionId, chat.failed);
  return ended;
}
