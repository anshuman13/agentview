import '../../../shared/node/mekkHome.js';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { mkdirSync, unlinkSync } from 'node:fs';
import { provider } from '../agent/registry.js';
import { quickAnswer } from '../agent/quickAnswer.js';
import { naming } from '../session/build/changeNames.js';
import { ownProfile } from '../chrome/launch.js';
import { errText } from '../../../shared/util.js';
import { chatCrons } from '../../../shared/chat/crons.js';
import { pageResult } from './app/openPage.js';
import { alarmResult } from './app/phoneAlarm.js';
import { command } from './commands.js';
import { connection } from './connection.js';
import {
  chatTool,
  closeByUser,
  createChat,
  dropJobRun,
  endRun,
  jobChat,
  newInFolder,
  openSaved,
  prompt,
  restored,
  reviseRun,
} from './chats.js';
import { liveList, broadcastLive, flushLive, runs } from './listing.js';
import { sketchDraws } from './cardSketches.js';
import { buildOp, flow, stopBuild } from './builds.js';
import { resumeEngineBuilds } from './engine.js';
import { cancelRestart, restart, restartStatus, sweepIdle } from './lifecycle.js';
import { startMorningDigest } from '../integrations/morningDigest.js';
import { tellHeld } from './night/morning.js';
import { isQuiet, night } from './night/night.js';
import { newChatInfo } from './start/how.js';
import { refreshMarks, sendMark, sendPins } from './seen.js';
import { lastActive } from './summary.js';
import { LAST, remember, saveAndExit } from './restore/persist.js';
import { moveProjects } from './restore/moveProjects.js';
import { restoreChats } from './restore/restoreChats.js';
import { answerFinding } from './findings/answer.js';
import { chatDays, eventsAfter, eventsAround, eventsBefore, findInChat } from './find.js';
import { allWork, workPage } from './work.js';
import { deleteChats, deleteOld, unmergedOf } from './remove/remove.js';
import { SOCK } from '../socket.js';
import { pidLock } from '../../../shared/node/pidLock.js';
import { takeOver } from './takeover.js';
import { hostPidFile, writePid } from './pidFile.js';
import { PORT, PROJECT, bySession, get, hub, live, tasks, viewers } from './state.js';
import type { Hello, HostRequest } from './protocol.js';
import { readJson } from '../../../shared/node/json.js';
import { log } from '../log.js';
import { applyAccountLabels } from '../settings.js';
import { forgetPrs } from '../integrations/github.js';
import { hubRows } from '../integrations/assistant.js';

const here = path.dirname(fileURLToPath(import.meta.url));

if (ownProfile()) {
  // biome-ignore lint/style/noProcessEnv: the host's own environment for its chats; no test loads main.ts
  process.env.BROWSER = path.resolve(here, '../../browser.sh');
  // biome-ignore lint/style/noProcessEnv: the host's own environment for its chats; no test loads main.ts
  process.env.AGENTVIEW_PORT = String(PORT);
}

naming.ask = quickAnswer;

process.on('uncaughtException', (err) => console.error('uncaught:', err));
process.on('unhandledRejection', (err) => console.error('unhandled:', err));

const served = () =>
  new Promise<boolean>((ok) => {
    const probe = net
      .connect(SOCK)
      .on('connect', () => {
        probe.destroy();
        ok(true);
      })
      .on('error', () => ok(false));
  });
// Another host already serving this port's socket keeps it; this one leaves.
if (await served()) process.exit(0);

applyAccountLabels();
sweepIdle();
// A night build tells of itself at its stop time.
startMorningDigest(
  () => runs.list().filter((r) => !isQuiet(r)),
  (r) => {
    const chat = live.get(r.chatId)?.chat;
    return chat && lastActive(chat);
  },
);
process.on('SIGTERM', saveAndExit);
process.on('SIGINT', saveAndExit);

function renameChat(sessionId: string, title: string) {
  const chat = bySession(sessionId);
  if (!chat) return;
  chat.title = title;
  broadcastLive();
}

async function addMcp(id: string, name: string) {
  const chat = get(id);
  const def = await provider(chat.driver.provider, chat.state.session.runtime).mcp.def(chat.cwd, name);
  if (!def) throw new Error(`${name} is not in your MCP config`);
  return chat.mcp.add(name, def);
}

function setViewers(counts: Record<string, number>, lastId: string) {
  hub.counts = counts;
  const last = live.get(lastId)?.chat;
  if (last) {
    hub.lastViewed = last;
    remember(last);
  }
  // A resumed chat starts its CLI once someone opens it, so the first prompt skips the cold start.
  for (const { chat } of live.values()) {
    if (!viewers(chat)) continue;
    // One chat that cannot start, such as an OpenRouter chat with no key, does not stop the others.
    try {
      chat.start();
    } catch (err) {
      chat.system(`Could not start: ${errText(err)}`, true);
    }
  }
  broadcastLive();
}

async function handle(req: HostRequest): Promise<unknown> {
  switch (req.op) {
    case 'hello':
      await ready;
      return {
        last: hub.lastViewed?.id ?? '',
        restarting: Boolean(hub.restarting),
        waitingOn: restartStatus().waitingOn,
        chats: liveList(),
        runs: runs.shown(),
      } satisfies Hello;
    case 'tool_call':
      return chatTool(get(req.id), req.name, req.args);
    case 'state':
      return get(req.id).view(req.limit);
    case 'events_before':
      return eventsBefore(get(req.id), req.before, req.limit);
    case 'events_around':
      return eventsAround(get(req.id), req.around);
    case 'events_after':
      return eventsAfter(get(req.id), req.after);
    case 'find':
      return findInChat(get(req.id), req.query);
    case 'days':
      return chatDays(get(req.id), req.zone);
    case 'work':
      return allWork(get(req.id));
    case 'work_page':
      return workPage(get(req.id), req.row, req.before);
    case 'build_flow':
      return flow(get(req.id));
    case 'build':
      return buildOp(get(req.id), req);
    case 'build_stop':
      return stopBuild(req.run);
    case 'design':
      return get(req.id).build.designActs.act(req.act);
    case 'plan':
      await get(req.id).plans.act(req.slug, req.act);
      return null;
    case 'sketch':
      return sketchDraws.act(req.card, req.act);
    case 'crons':
      return chatCrons(
        [...live.values()].map(({ chat }) => chat),
        Date.now(),
      );
    case 'cmd':
      await command(get(req.id), req.msg);
      return null;
    case 'open':
      return (await openSaved(req.sessionId)).id;
    case 'new':
      return newInFolder(req);
    case 'new_info':
      return newChatInfo(req.cwd);
    case 'job':
      return jobChat(req);
    case 'run_end':
      return endRun(req.id, req.why, req.pr);
    case 'run_drop':
      return dropJobRun(req.id, req.why);
    case 'run_revise':
      return reviseRun(req.id, req.text);
    case 'close':
      return closeByUser(get(req.id));
    case 'rename':
      return renameChat(req.sessionId, req.title);
    case 'seen':
      await sendMark(req.row);
      return broadcastLive();
    case 'restored':
      return restored(req.sessions);
    case 'unmerged':
      return unmergedOf(req.sessions);
    case 'delete':
      return deleteChats(req.sessions, req.unmerged);
    case 'delete_old':
      return deleteOld();
    case 'pins':
      return sendPins();
    case 'ask':
      return prompt(req.cwd, req.prompt, req.from, req.fresh);
    case 'mcp_add':
      return addMcp(req.id, req.name);
    case 'mcp_login':
      return get(req.id).mcp.login(req.name);
    case 'rewind_preview':
      return get(req.id).back.preview(req.prompt);
    case 'finding':
      return answerFinding(get(req.id), req.action, req.target, req.key);
    case 'changed_since':
      return get(req.id)
        .review.changedSince(req.review)
        .then((files) => ({ files }));
    case 'desktop':
      hub.desktopAt = req.at;
      return;
    case 'prs_changed':
      forgetPrs(req.cwd);
      return;
    case 'alarm_result':
      return alarmResult(req);
    case 'page_result':
      return pageResult(req);
    case 'viewers':
      return setViewers(req.counts, req.last);
    case 'restart':
      return restart(req.now, req.force, req.timeoutMs);
    case 'restart_status':
      return restartStatus();
    case 'restart_cancel':
      return cancelRestart();
  }
}

mkdirSync(path.dirname(SOCK), { recursive: true });
let markReady!: () => void;
const ready = new Promise<void>((ok) => (markReady = ok));
const host = net.createServer(connection(handle, flushLive));
// Two hosts can start at once; the one that loses the socket leaves before it opens any chat.
const socketLock = pidLock(`${SOCK}.lock`);
const won = await takeOver({
  listen: () =>
    new Promise((ok) => {
      const onError = (err: NodeJS.ErrnoException) => ok(err);
      host.once('error', onError).listen(SOCK, () => {
        host.off('error', onError);
        ok(null);
      });
    }),
  served,
  unlink: () => unlinkSync(SOCK),
  lock: socketLock.lock,
  unlock: socketLock.unlock,
});
if (!won) process.exit(0);
hub.serving = true;
writePid(hostPidFile(SOCK));
console.log(`agent host on ${SOCK} for ${PROJECT}`);

await refreshMarks();
void hubRows('facts').catch(() => undefined);
const last = await readJson<{ sessionId?: string } | null>(LAST, null);
hub.lastViewed =
  (await restoreChats().catch((err) => {
    console.error(`could not restore chats: ${errText(err)}`);
    return null;
  })) ??
  (await (last?.sessionId ? openSaved(last.sessionId) : createChat(PROJECT)).catch((err) => {
    process.stderr.write(`Could not open initial chat: ${errText(err)}\n`);
    return live.values().next().value?.chat;
  }));
markReady();
sketchDraws.resume();
resumeEngineBuilds();
night.start(() => runs.list(), tellHeld);
// Brings back the requests whose time has come. It looks at the clock, since a timer stands still while the Mac sleeps.
setInterval(() => {
  for (const chat of [...[...live.values()].map((l) => l.chat), ...tasks.values()]) chat.approvals.wake();
}, 5000);
void moveProjects().catch((err) => log('mekk', 'could not move the project folders', err));
