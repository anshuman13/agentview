import os from 'node:os';
import path from 'node:path';
import { unlinkSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import type { AgentSession } from '../../session/session.js';
import { readJson, writeJson, writeJsonSync } from '../../../../shared/node/json.js';
import { crashSaved, stoppedOf, type PersistedChat } from './restore.js';
import { runs } from '../listing.js';
import { SOCK } from '../../socket.js';
import { hostPidFile, removePid } from '../pidFile.js';
import { hub, live } from '../state.js';

export const LAST = path.join(os.homedir(), '.mekk-last.json');
export const RESTORE = path.join(os.homedir(), '.mekk', 'restore.json');

let remembered = '';
export function remember(chat: AgentSession) {
  const sessionId = chat.state.session.sessionId;
  if (!sessionId || sessionId === remembered) return;
  remembered = sessionId;
  writeFile(LAST, JSON.stringify({ sessionId, cwd: chat.cwd })).catch(() => {
    /* best effort: the last chat is only a hint for the next start */
  });
}

// These chats are deleted, so no restart opens them.
export async function forgetSaved(ids: string[]) {
  hub.unrestored = hub.unrestored.filter((c) => !ids.includes(c.sessionId));
  const last = await readJson<{ sessionId?: string } | null>(LAST, null);
  if (last?.sessionId && ids.includes(last.sessionId)) {
    await rm(LAST, { force: true });
    remembered = '';
  }
  saveSoon();
}

export function saveAndExit() {
  // A host that never got the socket has nothing to save, and the socket and saved chats belong to the one that did.
  if (!hub.serving) process.exit(0);
  const open: PersistedChat[] = [...live.values()].flatMap(({ chat }) => {
    const { sessionId } = chat.state.session;
    const { running, stopping } = chat.state.session;
    // A turn you just stopped does not go on after the restart.
    const stopped = stoppedOf(chat.state.events, chat.driver.runningTasks?.() ?? [], running && !stopping);
    return sessionId
      ? [
          {
            sessionId,
            provider: chat.state.session.provider,
            runtime: chat.state.session.runtime,
            crons: chat.crons,
            queued: chat.queuedMessages,
            held: chat.state.session.queueHeld,
            ...(stopped && { stopped }),
          },
        ]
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
  removePid(hostPidFile(SOCK));
  process.exit(0);
}

// A crash or kill skips saveAndExit, so the open chats with their scheduled jobs and queued messages are also written a
// second after a change (savedChanged calls this when a queue or the jobs change).
const persisted = new WeakSet<AgentSession>();
let saveTimer: NodeJS.Timeout | null = null;
export function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!hub.serving) return;
    const chats = crashSaved(
      [...live.values()].map(({ chat }) => ({
        sessionId: chat.state.session.sessionId,
        provider: chat.state.session.provider,
        runtime: chat.state.session.runtime,
        crons: chat.crons,
        queued: chat.queuedMessages,
        held: chat.state.session.queueHeld,
      })),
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

// Saves soon when a chat's queued messages or scheduled jobs differ from the last ones seen, so a crash keeps them.
const seen = new WeakMap<AgentSession, string>();
export function savedChanged(chat: AgentSession) {
  const key = JSON.stringify([chat.queuedMessages.map((m) => m.id), chat.state.session.queueHeld, chat.crons]);
  if ((seen.get(chat) ?? '') === key) return;
  seen.set(chat, key);
  saveSoon();
}
