import os from 'node:os';
import path from 'node:path';
import type { ChatRun, LiveChat } from '../../../shared/protocol.js';
import type { AgentSession } from '../session/session.js';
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
  if (run.engine || !run.needsYou || desktopActive(hub.desktopAt) || (chat && viewers(chat))) return;
  notifyRunNeeds(run, chat && summaryOf(chat));
}

export const runs = new Runs(
  path.join(os.homedir(), '.mekk', 'runs.json'),
  () => {
    broadcastLive();
    hub.runsChanged();
  },
  (run, failed) => {
    const chat = live.get(run.chatId)?.chat;
    if (chat?.tree?.own && run.kind === 'build' && !run.engine && !failed && run.why === 'done')
      setTimeout(() => land(chat), 0);
    if (run.why === STOPPED_BY_YOU || (chat && viewers(chat))) return;
    notifyRunEnded(run, chat ? path.basename(chat.cwd) : '', !desktopActive(hub.desktopAt), failed);
  },
  (run) => setTimeout(() => tellNeeds(run), SETTLE_MS),
);

export const learning = new LearnQueue({
  isLive: (id) => live.has(id),
  titleOf: (chat) => summaryOf(chat).title,
  runs: () => runs.list(),
});

const building = (id: string) => runs.buildFor(id)?.state === 'running';
const stalls = stallWatch(
  (id) => {
    const l = live.get(id);
    if (!l) return;
    const s = summaryOf(l.chat);
    notifyStall(
      s,
      stallBody(s, openTool(l.chat), building(id) ? l.chat.build : undefined),
      viewers(l.chat),
      desktopActive(hub.desktopAt),
    );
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
    run: runs.activeFor(chat.id),
    refresh: broadcastLive,
  });
export const liveList = () =>
  [...live.values()].map((l) => summaryOf(l.chat)).sort((a, b) => b.lastActive - a.lastActive);

let liveTimer: NodeJS.Timeout | null = null;
let runsSent = -1;
const sendLive = sendWhenChanged((chats: LiveChat[]) => broadcast({ type: 'live', chats }));
const sendRuns = sendWhenChanged((list: ChatRun[]) => broadcast({ type: 'runs', runs: list }));
export function broadcastLive() {
  if (liveTimer) return;
  liveTimer = setTimeout(() => {
    liveTimer = null;
    for (const { chat } of live.values()) chat.watchHistory(viewers(chat) > 0);
    sendLive(liveList());
    if (runs.version !== runsSent) {
      runsSent = runs.version;
      sendRuns(runs.shown());
    }
  }, 100);
}
