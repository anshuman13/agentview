import os from 'node:os';
import path from 'node:path';
import { unlinkSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import type { AgentSession } from '../session/session.js';
import { writeJson, writeJsonSync } from '../../../shared/node/json.js';
import { crashSaved, stoppedOf, type Saved } from './restore.js';
import { runs } from './listing.js';
import { SOCK } from '../socket.js';
import { hub, live } from './state.js';

export const LAST = path.join(os.homedir(), '.agentview-last.json');
export const RESTORE = path.join(os.homedir(), '.agentview', 'restore.json');

let remembered = '';
export function remember(chat: AgentSession) {
  const sessionId = chat.state.session.sessionId;
  if (!sessionId || sessionId === remembered) return;
  remembered = sessionId;
  writeFile(LAST, JSON.stringify({ sessionId, cwd: chat.cwd })).catch(() => {
    /* best effort: the last chat is only a hint for the next start */
  });
}

export function saveAndExit() {
  // A host that never got the socket has nothing to save, and the socket and saved chats belong to the one that did.
  if (!hub.serving) process.exit(0);
  const open: Saved[] = [...live.values()].flatMap(({ chat }) => {
    const { sessionId } = chat.state.session;
    const stopped = stoppedOf(chat.state.events, chat.driver.runningTasks?.() ?? [], chat.state.session.running);
    return sessionId
      ? [{ sessionId, crons: chat.crons, queued: chat.queuedMessages, ...(stopped && { stopped }) }]
      : [];
  });
  const chats = [...open, ...hub.unrestored.filter((u) => !open.some((c) => c.sessionId === u.sessionId))];
  writeJsonSync(RESTORE, { view: hub.lastViewed?.state.session.sessionId, chats });
  runs.flush();
  try {
    unlinkSync(SOCK);
  } catch {
    /* the socket file may already be gone */
  }
  process.exit(0);
}

// A crash or kill skips saveAndExit, so the chats with an open run or queued messages are also written a second after
// a change (queuedChanged calls this when a queue changes). Running work stays out: it would be stale by then.
const persisted = new WeakSet<AgentSession>();
let saveTimer: NodeJS.Timeout | null = null;
export function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!hub.serving || hub.restarting) return;
    const chats = crashSaved(
      [...live.values()].map(({ chat }) => ({
        id: chat.id,
        sessionId: chat.state.session.sessionId,
        queued: chat.queuedMessages,
      })),
      runs,
    );
    const kept = hub.unrestored.filter((u) => !chats.some((c) => c.sessionId === u.sessionId));
    writeJson(RESTORE, { view: hub.lastViewed?.state.session.sessionId, chats: [...chats, ...kept] }).catch(() => {
      /* best effort: saveAndExit writes the file again on a clean exit */
    });
  }, 1000);
}

hub.runsChanged = saveSoon;

export function saveWhenNew(chat: AgentSession) {
  if (persisted.has(chat)) return;
  persisted.add(chat);
  saveSoon();
}

// Saves soon when a chat's queued messages differ from the last ones seen, so a crash keeps what was typed.
const queuedSeen = new WeakMap<AgentSession, string>();
export function queuedChanged(chat: AgentSession) {
  const key = chat.queuedMessages.map((m) => m.id).join(' ');
  if ((queuedSeen.get(chat) ?? '') === key) return;
  queuedSeen.set(chat, key);
  saveSoon();
}
