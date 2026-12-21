import path from 'node:path';
import { stat } from 'node:fs/promises';
import type { Account, AgentRuntime, Provider, ServerMessage } from '../../../shared/protocol.js';
import { savedChat } from '../agent/allChats.js';
import { resolveRoute, provider, rememberProvider, transcriptPath } from '../agent/registry.js';
import { AgentSession } from '../session/session.js';
import { phoneAlarm } from './phoneAlarm.js';
import { READY, firstSentence } from '../session/build/runs.js';
import { groupOf, latestOf, linkSubChat, rootOf } from '../session/build/subChats.js';
import { linkSpawned, spawnedOf } from '../session/build/spawned.js';
import { linkBuild } from '../board/link.js';
import { UNATTENDED_INSTRUCTION } from '../session/prompts.js';
import { hasWork } from '../workspace/git.js';
import { runWorktree } from '../workspace/review.js';
import { removeRunWorktree } from '../workspace/worktrees.js';
import { errText } from '../../../shared/util.js';
import { BUILD_CAP_PCT, parseBuild } from '../../../shared/build/build.js';
import { latestSample } from '../usage/store.js';
import { loadSettings } from '../settings.js';
import { desktopActive } from '../presence.js';
import { notifyAway, watched } from '../integrations/notify.js';
import { allowedFolder } from '../workspace/files.js';
import { applyInitialModel } from './initialModel.js';
import { watchFiles } from './watchFiles.js';
import { lastActive } from './summary.js';
import { broadcastLive, learning, runs, seenRunning, summaryOf } from './listing.js';
import { savedChanged, remember, saveSoon, saveWhenNew } from './persist.js';
import type { HostRequest } from './protocol.js';
import { callTool } from '../agent/tools/index.js';
import { PROJECT, broadcast, bySession, get, hub, live, push, viewers } from './state.js';

function onChatMessage(chat: AgentSession, m: ServerMessage) {
  broadcast(m, chat);
  const away = () => (viewers(chat) ? null : summaryOf(chat));
  notifyAway(m, away, () => desktopActive(hub.desktopAt));
  if (m.type === 'session' && chat.state.session.sessionId) {
    provider(chat.driver.provider, chat.state.session.runtime).rememberAccount?.(
      chat.state.session.sessionId,
      chat.state.session.account,
    );
    rememberProvider(chat.state.session.sessionId, chat.driver.provider, chat.state.session.runtime);
    linkPendingSpawn(chat.id, chat.state.session.sessionId);
    chat.firstSession ??= chat.state.session.sessionId;
    const spec = runs.buildFor(chat.id)?.spec;
    if (spec) void linkBuild(chat.cwd, spec, chat.state.session.sessionId);
  }
  if (m.type === 'session' && chat === hub.lastViewed) remember(chat);
  if (m.type === 'session') saveWhenNew(chat);
  if (m.type !== 'append') savedChanged(chat);
  const woke = seenRunning(chat, watched(chat.state));
  const listed =
    m.type === 'event' ? m.event.kind === 'user' : m.type === 'session' ? listedChanged(chat) : m.type !== 'append';
  if (woke || listed) broadcastLive();
}

function linkPendingSpawn(chatId: string, sessionId: string) {
  const parent = pendingSpawns.get(chatId);
  if (!parent) return;
  pendingSpawns.delete(chatId);
  void linkSpawned(sessionId, parent).catch(() => {
    /* best effort: the chat runs fine without the link to its parent */
  });
}

// The session fields the live list shows, so a session message that only moves context or cache does not rebuild the list.
const listedKeys = new WeakMap<AgentSession, string>();
function listedChanged(chat: AgentSession) {
  const { sessionId, running, model, provider, pr, mcp } = chat.state.session;
  const key = JSON.stringify([sessionId, running, model, provider, pr, mcp.map((m) => m.status)]);
  if (listedKeys.get(chat) === key) return false;
  listedKeys.set(chat, key);
  return true;
}

// A chat is unattended while it has a job run that is not done, also after a restart.
const unattendedSession = (sessionId?: string) => Boolean(runs.jobOfSession(sessionId));

export async function createChat(
  cwd: string,
  resume?: string,
  title = '',
  fork = false,
  choice?: Provider,
  unattended = unattendedSession(resume),
  account?: Account,
  inherited?: AgentRuntime,
) {
  // The account a chat starts on depends on the limit marks, so a wrong one is cleared first.
  const route = resolveRoute(resume, choice ?? (resume ? undefined : loadSettings().defaultProvider), inherited);
  const p = provider(route.provider, route.runtime);
  await p.verifyLimits(cwd, resume, account);
  const chat = new AgentSession(cwd, p.driver(cwd, resume, fork, unattended, account), resume ?? null);
  chat.state.session.runtime = route.runtime;
  const gone = !(await isDir(cwd));
  if (gone) chat.state.session.readOnly = true;
  chat.runs = runs;
  chat.transcriptPath = transcriptPath;
  chat.onSubChat = (child, parent, via) =>
    void linkSubChat(child, parent, via)
      .then(async () => {
        chat.title ||= (await rootTitle(child)) ?? '';
      })
      .catch(() => {
        /* best effort: the sub chat runs fine without the link */
      });
  chat.resumeLine = (id, dir, sessionId, account) => provider(id, route.runtime).resume(dir, sessionId, account);
  chat.title = title;
  chat.onIdle = () => learning.later(chat);
  const job = runs.jobOfSession(resume);
  if (job) runs.update(job.id, { chatId: chat.id });
  chat.onJobTurn = (id, failed) => void reviewJob(chat, id, failed);
  chat.startBuild = buildChat;
  chat.approveBuild = approveBuilds;
  chat.phoneAlarm = phoneAlarm;
  await chat.loadHistory();
  await chat.hooks.load();
  chat.onMessage((m) => onChatMessage(chat, m));
  if (!resume || fork) chat.start();
  const watcher = gone
    ? { close: () => undefined }
    : watchFiles(cwd, (rel) => chat.fileChangedExternally(rel, othersRunning(chat)));
  live.set(chat.id, { chat, watcher });
  broadcastLive();
  return chat;
}

const othersRunning = (chat: AgentSession) =>
  [...live.values()].some((l) => l.chat !== chat && l.chat.cwd === chat.cwd && l.chat.state.session.running);

export function closeChat(chat: AgentSession) {
  learning.forget(chat.id);
  chat.close();
  seenRunning(chat, false);
  live.get(chat.id)?.watcher.close();
  live.delete(chat.id);
  saveSoon();
  push({ closed: chat.id });
  broadcastLive();
}

export async function closeByUser(chat: AgentSession, fallbackCwd = chat.cwd) {
  const others = [...live.values()].map((l) => l.chat).filter((c) => c !== chat);
  const next = others.sort((a, b) => lastActive(b) - lastActive(a))[0] ?? (await createChat(fallbackCwd));
  if (hub.lastViewed === chat) hub.lastViewed = next;
  closeChat(chat);
  return next.id;
}

const isDir = (dir: string) =>
  stat(dir)
    .then((s) => s.isDirectory())
    .catch(() => false);

// Two opens of one session at once (phone and desktop) share one chat.
const opening = new Map<string, Promise<AgentSession>>();
// Any session of a chat split by /clear opens its latest sub-chat.
export async function openSaved(asked: string) {
  const sessionId = await latestOf(asked);
  const open = bySession(sessionId);
  if (open) return open;
  const pending = opening.get(sessionId) ?? resumeSaved(sessionId).finally(() => opening.delete(sessionId));
  opening.set(sessionId, pending);
  return pending;
}

async function resumeSaved(sessionId: string) {
  const info = await savedChat(sessionId);
  if (!info) throw new Error('Session not found');
  if (!info.cwd) throw new Error('This session has no folder recorded, so it cannot be resumed');
  const dir = path.resolve(info.cwd);
  // A chat whose folder is gone opens read-only, so its transcript stays readable.
  if ((await isDir(dir)) && dir !== PROJECT && !allowedFolder(dir))
    throw new Error(`Not a workspace folder: ${info.cwd}`);
  return createChat(dir, sessionId, (await rootTitle(sessionId)) ?? info.title);
}

// A sub-chat shows its chat's title: the root session's.
async function rootTitle(sessionId: string) {
  const root = await rootOf(sessionId);
  if (root === sessionId) return null;
  return (await savedChat(root))?.title ?? null;
}

export async function newChat(
  cwd: string,
  from: AgentSession | undefined,
  fork?: string,
  choice?: Provider,
  account?: Account,
  inherited?: AgentRuntime,
) {
  const dir = path.resolve(cwd);
  if (dir !== from?.cwd && dir !== PROJECT && !allowedFolder(dir)) throw new Error(`Not a workspace folder: ${dir}`);
  if (!(await isDir(dir))) throw new Error(`Folder no longer exists: ${dir}`);
  if (!fork) return createChat(dir, undefined, '', false, choice, undefined, account, inherited);
  // A side chat starts untitled, so its first question names it.
  const chat = await createChat(dir, fork, '', true, choice);
  chat.titleFrom = chat.state.events.length;
  return chat;
}

// Fork from here: a new chat holding the conversation up to and with one reply (all of it without one), with a line that opens the parent.
export async function forkFrom(
  from: AgentSession,
  replyId: string | null,
  title = from.title ? `${from.title} (fork)` : '',
) {
  const sessionId = await from.forkAt(replyId, title || undefined);
  rememberProvider(sessionId, from.driver.provider, from.state.session.runtime);
  const chat = await createChat(from.cwd, sessionId, title, false, from.driver.provider);
  chat.system(`Forked from ${from.title || 'this chat'}`, false, undefined, from.state.session.sessionId ?? undefined);
  return chat;
}

// /subtask <task>: a copy of the whole chat, titled from the task, works on it while the user stays here.
export function subtask(chat: AgentSession, text: string, task: string, id: string) {
  chat.pushEvent({ id, kind: 'user', text, at: Date.now() });
  if (!task) return chat.system('Usage: /subtask <task>');
  if (!chat.driver.capabilities.forkAt) return chat.system('This chat cannot start a subtask', true);
  forkFrom(chat, null, firstSentence(task, 70)).then(
    (copy) => {
      copy.prompt(task).catch((err) => copy.system(`Not sent: ${errText(err)}`, true));
      chat.system('Started the subtask in a new chat', false, undefined, copy.state.session.sessionId ?? undefined);
    },
    (err) => chat.system(`Subtask not started: ${errText(err)}`, true),
  );
}

export async function prompt(
  cwd: string,
  text: string,
  from?: string,
  fresh = false,
  choice: Provider = 'claude',
  model?: string,
) {
  const inherited = from ? get(from)?.state.session : undefined;
  const runtime = resolveRoute(
    undefined,
    choice,
    inherited?.provider === choice ? inherited.runtime : undefined,
  ).runtime;
  const reuse = fresh
    ? undefined
    : [...live.values()]
        .map((l) => l.chat)
        .filter(
          (c) =>
            c.cwd === cwd &&
            c.driver.provider === choice &&
            c.state.session.runtime === runtime &&
            !c.state.session.running &&
            !c.state.pending.length,
        )
        .sort((a, b) => lastActive(b) - lastActive(a))[0];
  const chat =
    reuse ??
    (from
      ? await newChat(cwd, get(from), undefined, choice, undefined, runtime)
      : await createChat(cwd, undefined, '', false, choice));
  if (!reuse) {
    if (chat.state.session.runtime === 'openrouter-native' && model !== undefined) await chat.setModel(model);
    else applyInitialModel(chat, model);
  }
  chat.prompt(text).catch((err) => chat.system(`Not sent: ${errText(err)}`, true));
  return chat.id;
}

// Build chat id -> session id of the chat that started it, until the build chat's first session id is known.
export const pendingSpawns = new Map<string, string>();

// The start_build tool: a new chat in the project runs the build, so the calling chat keeps its context.
// from is the calling chat's session id.
export async function buildChat(cwd: string, line: string, from?: string | null) {
  const args = parseBuild(line);
  if (!args || args === 'usage') throw new Error('Give a request or a spec');
  // The build runs on the calling chat's provider, account and effort.
  const caller = from ? bySession(from) : undefined;
  const chat = await newChat(
    cwd,
    undefined,
    undefined,
    caller?.driver.provider,
    caller?.driver.account,
    caller?.state.session.runtime,
  );
  if (caller?.state.session.effort) void chat.setEffort(caller.state.session.effort);
  const blocked =
    chat.driver.capabilities.builds !== false
      ? await chat.driver.buildBlocked?.()
      : 'builds are unavailable in this chat';
  if (blocked) {
    closeChat(chat);
    throw new Error(blocked);
  }
  // A spec build over the weekly cap would end before its first task, so it is not started.
  const week = args.spec
    ? latestSample(chat.driver.provider === 'claude' ? chat.driver.account : chat.driver.provider)?.week?.pct
    : undefined;
  if (week != null && week >= BUILD_CAP_PCT) {
    closeChat(chat);
    throw new Error(`weekly usage is ${week}%, and builds stop at ${BUILD_CAP_PCT}%`);
  }
  if (from) {
    pendingSpawns.set(chat.id, from);
    chat.spawnedBy = from;
  }
  chat.build.start(line, args);
  return chat.id;
}

// The open build chats the session from started (also those its earlier sub-chats started), or the one named by chat
// (its chat id or session id): each paused run resumes, as Build all or Resume on its card does.
export async function approveBuilds(from: string, chat?: string) {
  const parents = await groupOf(from);
  const children = (await Promise.all(parents.map(spawnedOf))).flat();
  const members = new Set((await Promise.all(children.map(groupOf))).flat());
  const builds = [...live.values()]
    .map((l) => l.chat)
    .filter(
      (c) =>
        (c.spawnedBy && parents.includes(c.spawnedBy)) ||
        (c.state.session.sessionId && members.has(c.state.session.sessionId)),
    )
    .filter((c) => !chat || c.id === chat || c.state.session.sessionId === chat);
  const paused = builds.flatMap((c) => {
    const run = runs.buildFor(c.id);
    return run && run.state === 'paused' ? [{ c, run }] : [];
  });
  if (paused.length === 0)
    return builds.length ? 'No build is waiting: they are running or done.' : 'This chat has no open build to approve.';
  for (const { c, run } of paused) c.runControl(run.id, 'resume');
  return `Approved: ${paused.map(({ run }) => run.title).join('; ')}`;
}

// A scheduled coding job: a chat on the job's provider in a worktree the server made, on the job's account when it picked one (Claude only), with a run that holds the job's branch and worktree.
export async function jobChat(job: Extract<HostRequest, { op: 'job' }>) {
  const p = job.provider ?? 'claude';
  const chat = await createChat(
    job.cwd,
    undefined,
    job.title,
    false,
    p,
    true,
    p === 'claude' ? job.account : undefined,
  );
  const runId = runs.start({
    kind: 'job',
    sessionId: '',
    chatId: chat.id,
    title: job.title,
    what: job.prompt,
    provider: p,
    jobId: job.jobId,
    branch: job.branch,
    repo: job.repo,
    worktree: job.cwd,
    paseo: job.paseo,
  });
  chat
    .prompt(`${job.prompt}\n\n${UNATTENDED_INSTRUCTION}`)
    .catch((err) => runs.end(runId, errText(err).split('\n')[0]));
  return chat.id;
}

// A job turn ended: a run with changes waits for review, an empty one is cleaned up, or ends Failed when its turn failed.
export async function reviewJob(_chat: AgentSession, id: string, failed: boolean) {
  const run = runs.get(id);
  if (!run) return;
  try {
    const { cwd, env } = await runWorktree(run);
    if (await hasWork(cwd, env)) return runs.update(id, { state: 'paused', why: READY, review: 'pending' });
    if (failed) return runs.end(id, 'Failed');
    await dropJobRun(id, 'No changes');
  } catch (err) {
    console.error(`could not review job run ${id}: ${errText(err)}`);
    runs.end(id, errText(err).split('\n')[0]);
  }
}

// Ends a job run and removes its worktree; the chat stays in Sessions. The run ends first, since closing the chat would end it as closed. The worktree goes last, once no chat has it open, and a replacement chat opens in the main checkout.
export async function dropJobRun(id: string, why: string) {
  const run = runs.get(id);
  if (run?.kind !== 'job') throw new Error('The run is not open');
  if (run.state !== 'done') {
    runs.update(id, { review: undefined });
    runs.end(id, why);
  }
  const chat = live.get(run.chatId)?.chat ?? (run.sessionId ? bySession(run.sessionId) : undefined);
  if (chat) await closeByUser(chat, run.repo);
  await removeRunWorktree(run);
}

export function endRun(id: string, why: string, pr?: string) {
  const run = runs.get(id);
  if (run?.kind !== 'job' || run.state === 'done') throw new Error('The run is not open');
  if (pr && run.review !== 'pending') throw new Error('The run is not waiting for review');
  runs.update(id, { review: undefined, ...(pr && { pr }) });
  runs.end(id, why);
}

// The note goes to the run's chat, which is reopened when it was closed.
export async function reviseRun(id: string, text: string) {
  const run = runs.get(id);
  if (run?.review !== 'pending') throw new Error('The run is not waiting for review');
  const chat = await openSaved(run.sessionId);
  runs.update(id, { chatId: chat.id, state: 'running', why: '', review: undefined });
  chat.prompt(text).catch((err) => runs.end(id, errText(err).split('\n')[0]));
}

// A call from the chat's stdio tool server runs with the chat's own context, so an unattended chat's refusals apply.
export const chatTool = (chat: AgentSession, name: string, args: unknown) =>
  callTool(name, args, {
    cwd: chat.cwd,
    chatId: chat.state.session.sessionId,
    provider: chat.driver.provider,
    host: chat,
    unattended: chat.driver.unattended,
  });
