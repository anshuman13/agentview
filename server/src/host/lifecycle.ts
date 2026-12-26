import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentSession } from '../session/session.js';
import { busy, busyWhy } from './restore/restore.js';
import { codeHash } from './hash.js';
import { lastActive } from './summary.js';
import { closeChat, tidyTrees } from './chats.js';
import { runs, summaryOf } from './listing.js';
import { saveAndExit } from './restore/persist.js';
import { notice, post } from '../integrations/notify.js';
import { log } from '../log.js';
import { undone } from '../workspace/kept/undone.js';
import { holdEngine } from './engine.js';
import { apis, broadcast, hub, live, tasks, viewers } from './state.js';
import type { RestartWait } from '../../../shared/protocol.js';

const IDLE_MS = 10 * 60 * 1000;
const ORPHAN_MS = 5 * 60 * 1000;

const here = path.dirname(fileURLToPath(import.meta.url));
const CODE = () => codeHash(path.join(here, 'main.ts'), [path.resolve(here, '../../package.json')]);
const BOOT_CODE = CODE();

const idle = (chat: AgentSession) =>
  !busy(chat) &&
  chat.crons.length === 0 &&
  !runs.activeFor(chat.id) &&
  chat.state.pending.length === 0 &&
  viewers(chat) === 0 &&
  chat !== hub.lastViewed;

const anyBusy = () => [...live.values()].some(({ chat }) => busy(chat)) || [...tasks.values()].some(busy);

// The chats a restart waits on, with why each one is busy.
export const busyList = (): RestartWait[] => [
  ...[...live.values()].flatMap(({ chat }) => {
    const why = busyWhy(chat, Boolean(runs.buildFor(chat.id)));
    return why ? [{ id: chat.id, title: summaryOf(chat).title, why }] : [];
  }),
  ...[...tasks.values()].flatMap((s) => {
    const why = busyWhy(s, true);
    return why ? [{ id: s.id, title: s.title, why }] : [];
  }),
];

const TIDY_MS = 10 * 60_000;

export function sweepIdle() {
  setInterval(() => void tidyTrees().catch((err) => log('worktree', 'tidy failed', err)), TIDY_MS);
  setInterval(() => undone.prune(), TIDY_MS);
  let orphaned = 0;
  setInterval(() => {
    for (const { chat } of live.values()) if (idle(chat) && Date.now() - lastActive(chat) > IDLE_MS) closeChat(chat);
    // With no API server for a while (Mekk quit) and nothing running, save the chats and leave.
    orphaned = apis.size ? 0 : orphaned || Date.now();
    if (orphaned && Date.now() - orphaned > ORPHAN_MS && !anyBusy()) saveAndExit();
  }, 60_000);
}

const WAIT_MS = 30 * 60_000;
const HOLD_MS = 3 * 60_000;
let deadline = 0;

function holdBuilds(on: boolean) {
  if (runs.holdSteps === on) return;
  runs.holdSteps = on;
  holdEngine(on);
  if (!on) for (const { chat } of live.values()) chat.build?.release();
}

const waitsOnOthers = () => [...live.values()].some(({ chat }) => !runs.buildFor(chat.id) && busy(chat));

export type RestartStatus = { restarting: boolean; waitingOn?: RestartWait[] };

export const restartStatus = (): RestartStatus =>
  hub.restarting ? { restarting: true, waitingOn: busyList() } : { restarting: false };

// Only when the host's own code changed on disk, unless forced: restarting the host ends running Claude processes.
// It waits until no chat is busy; at the deadline it is cancelled, so a turn is never cut unless `now` asks for it.
export function restart(now: boolean, force: boolean, timeoutMs = WAIT_MS): RestartStatus {
  if (!force && CODE() === BOOT_CODE) return { restarting: false };
  if (now) saveAndExit();
  if (!hub.restarting) {
    let sent = busyList();
    broadcast({ type: 'restarting', waitingOn: sent });
    deadline = Date.now() + timeoutMs;
    holdBuilds(true);
    let heldFrom = Date.now();
    hub.restarting = setInterval(() => {
      const waiting = busyList();
      // Builds do not stand still for long behind a chat that stays busy; they hold again once it is idle.
      if (!waitsOnOthers()) heldFrom = Date.now();
      holdBuilds(Date.now() - heldFrom < HOLD_MS);
      if (!waiting.length) saveAndExit();
      else if (Date.now() >= deadline) cancelRestart(waiting, timeoutMs);
      else if (JSON.stringify(waiting) !== JSON.stringify(sent)) {
        sent = waiting;
        broadcast({ type: 'restarting', waitingOn: waiting });
      }
    }, 1000);
  }
  return restartStatus();
}

export function cancelRestart(waiting?: RestartWait[], timeoutMs = 0): RestartStatus {
  if (!hub.restarting) return { restarting: false };
  clearInterval(hub.restarting);
  hub.restarting = null;
  holdBuilds(false);
  const text = waiting
    ? `Restart cancelled: ${waiting.map((w) => w.title).join(', ')} still busy after ${Math.round(timeoutMs / 60_000)} min. Force it with ?force`
    : 'Restart cancelled';
  broadcast({ type: 'restart_cancelled', text });
  if (waiting) post('Restart cancelled', '', text, notice('finished'));
  return { restarting: false };
}
