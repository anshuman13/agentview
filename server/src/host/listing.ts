import os from 'node:os';
import path from 'node:path';
import type { ChatRun, LiveChat, ServerMessage } from '../../../shared/protocol.js';
import type { AgentSession } from '../session/session.js';
import { wroteAt } from '../agent/steps.js';
import { Runs, STOPPED_BY_YOU } from '../session/build/runs.js';
import { errText } from '../../../shared/util.js';
import { desktopActive } from '../presence.js';
import {
  BUILD_STALL_MS,
  STALL_MS,
  notifyRunEnded,
  notifyRunNeeds,
  notifyStall,
  stallBody,
  stallWatch,
} from '../integrations/notify.js';
import { sendWhenChanged } from './changed.js';
import { LearnQueue } from './learnQueue.js';
import { night, quietTurns } from './night/night.js';
import { unseenChat } from './seen.js';
import { openTool, summary } from './summary.js';
import { broadcast, hub, live, viewers } from './state.js';

// A build commits without pushing. Its branch goes to the project once all of it is done.
const LAND =
  "The build is done. Rebase its branch onto the default branch, run the project's checks, and push the way the project's rules say: a pull request where it uses them, else to the default branch. If those rules or I said to ask before pushing, ask first.";
const land = (chat: AgentSession) =>
  void chat.prompt(LAND).catch((err) => chat.system(`Not sent: ${errText(err)}`, true));

// By then the run has its reason, and one that went on by itself no longer waits.
const SETTLE_MS = 2000;
function tellNeeds(run: ChatRun) {
  const chat = live.get(run.chatId)?.chat;
  // A build on the engine tells of each question by itself.
  if (run.engine || !run.needsYou || night.hold(run) || desktopActive(hub.desktopAt) || (chat && viewers(chat))) return;
  notifyRunNeeds(run, chat && summaryOf(chat));
}

export const runs = new Runs(
  path.join(os.homedir(), '.mekk', 'runs.json'),
  () => {
    broadcastLive();
    hub.runsChanged();
    // Once the change is whole.
    queueMicrotask(() => night.check());
  },
  (run, failed) => {
    const chat = live.get(run.chatId)?.chat;
    if (chat?.tree?.own && run.kind === 'build' && !run.engine && !failed && run.why === 'done')
      setTimeout(() => land(chat), 0);
    if (run.why === STOPPED_BY_YOU || (chat && viewers(chat)) || night.hold(run, failed)) return;
    notifyRunEnded(run, chat ? path.basename(chat.cwd) : '', !desktopActive(hub.desktopAt), failed);
  },
  (run) => setTimeout(() => tellNeeds(run), SETTLE_MS),
);

export const learning = new LearnQueue({
  isLive: (id) => live.has(id),
  titleOf: (chat) => summaryOf(chat).title,
  runs: () => runs.list(),
});

// Whether this message of a chat comes from a build that stays quiet until its stop time: a request of one of its tasks, or
// anything of a build in the chat itself.
export function holdsMessage(chat: AgentSession, m: ServerMessage) {
  const asks = m.type === 'pending';
  // You put it off, so it rings at its own time.
  if (asks && m.request.until) return true;
  if (!asks && !(m.type === 'event' && m.event.kind === 'result')) return false;
  if (asks && chat.approvals.isShared(m.request.id)) return night.hold(runs.activeFor(chat.id));
  return night.hold(quietTurns(runs.list(), chat.id));
}

const holdsStall = (chat: AgentSession) => {
  const { pending, session } = chat.state;
  const onlyTasks = !session.running && pending.length > 0 && pending.every((r) => chat.approvals.isShared(r.id));
  return night.hold(onlyTasks ? runs.activeFor(chat.id) : quietTurns(runs.list(), chat.id));
};

const building = (id: string) => runs.buildFor(id)?.state === 'running';
const stalls = stallWatch(
  (id) => {
    const l = live.get(id);
    if (!l) return;
    const s = summaryOf(l.chat);
    const body = stallBody(s, openTool(l.chat), building(id) ? l.chat.build : undefined);
    if (!holdsStall(l.chat)) notifyStall(s, body, viewers(l.chat), desktopActive(hub.desktopAt));
    broadcastLive();
  },
  60_000,
  (id) => (building(id) ? BUILD_STALL_MS : STALL_MS),
);

export const seenRunning = (chat: AgentSession, running: boolean) => stalls.seen(chat.id, running);

export const summaryOf = (chat: AgentSession) =>
  summary(chat, {
    stalled: stalls.stalled(chat.id),
    unseen: unseenChat(chat),
    quietTurns: Boolean(quietTurns(runs.list(), chat.id)),
    run: runs.activeFor(chat.id),
    refresh: broadcastLive,
  });
export const liveList = () =>
  [...live.values()].map((l) => summaryOf(l.chat)).sort((a, b) => b.lastActive - a.lastActive);

let liveTimer: NodeJS.Timeout | null = null;
let runsSent = -1;
const sendLive = sendWhenChanged((chats: LiveChat[]) => broadcast({ type: 'live', chats }));
const sendRuns = sendWhenChanged((list: ChatRun[]) => broadcast({ type: 'runs', runs: list }));
function tellLive() {
  liveTimer = null;
  for (const { chat } of live.values()) chat.watchHistory(viewers(chat) > 0);
  sendLive(liveList());
  if (runs.version !== runsSent) {
    runsSent = runs.version;
    sendRuns(runs.shown());
  }
}
export function broadcastLive() {
  liveTimer ??= setTimeout(tellLive, 100);
}
// Sends a list that waits at once.
export function flushLive() {
  if (!liveTimer) return;
  clearTimeout(liveTimer);
  tellLive();
}

export function whoWrote(file: string, mtime: number): { title: string } | null {
  let last: { chat: AgentSession; at: number } | undefined;
  for (const { chat } of live.values()) {
    const at = wroteAt(chat.state.events, chat.cwd, file, mtime);
    if (at !== undefined && at > (last?.at ?? 0)) last = { chat, at };
  }
  return last ? { title: summaryOf(last.chat).title } : null;
}
