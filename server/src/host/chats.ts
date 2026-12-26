import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { stat } from 'node:fs/promises';
import type { Account, AgentRuntime, Provider, ServerMessage, StartHow } from '../../../shared/protocol.js';
import { renameChat, savedChat } from '../agent/allChats.js';
import { resolveRoute, provider, rememberProvider, transcriptPath } from '../agent/registry.js';
import { archivedAs, readable, restoreSessions } from '../agent/claude/sessions/bin.js';
import { AgentSession } from '../session/session.js';
import { lookAtPage } from './app/openPage.js';
import { phoneAlarm } from './app/phoneAlarm.js';
import { READY, firstSentence } from '../session/build/runs.js';
import { groupOf, latestOf, linkSubChat, rootOf } from '../agent/subChats.js';
import { linkSide, linkSpawned, spawnedOf } from '../agent/spawned.js';
import { linkBuild } from '../board/link.js';
import { UNATTENDED_INSTRUCTION } from '../session/prompts.js';
import { hasWork, safeGit } from '../workspace/git.js';
import { runWorktree } from '../workspace/review.js';
import { changedSettings } from '../workspace/holds.js';
import { removeRunWorktree } from '../workspace/worktrees.js';
import {
  ChatTree,
  ownTree,
  reviveTree,
  savedTree,
  saveTree,
  type SavedTree,
  sweepTrees,
  treeRepo,
} from '../workspace/chatTree.js';
import { waitedFor } from '../../../shared/chat/commands.js';
import { chatTitle, errText, inside } from '../../../shared/util.js';
import { BUILD_CAP_PCT, parseBuild, type BuildArgs } from '../../../shared/build/build.js';
import { latestSample } from '../usage/store.js';
import { log } from '../log.js';
import { loadSettings } from '../settings.js';
import { desktopActive } from '../presence.js';
import { notifyAway, watched } from '../integrations/notify.js';
import { allowedFolder } from '../workspace/files.js';
import { applyInitialModel } from './start/initialModel.js';
import { moveOpened } from './restore/moveProjects.js';
import { howIn, howText, keepHow, setHow } from './start/how.js';
import { watchFiles } from './watchFiles.js';
import { lastActive } from './summary.js';
import { chatBuilds, nameChat, onEngine, startPlan, takeBuilds, typedBuild } from './builds.js';
import { engineFolders } from './engine.js';
import { wholeChat } from './find.js';
import { broadcastLive, holdsMessage, learning, runs, seenRunning, summaryOf } from './listing.js';
import { endedFailed, noteSeen, refreshMarks } from './seen.js';
import { savedChanged, remember, saveSoon, saveWhenNew } from './restore/persist.js';
import type { HostRequest } from './protocol.js';
import { callTool, toolsFor } from '../agent/tools/index.js';
import { PROJECT, broadcast, bySession, get, hub, live, push, viewers } from './state.js';

function onChatMessage(chat: AgentSession, m: ServerMessage) {
  broadcast(m, chat);
  const away = () => (viewers(chat) ? null : summaryOf(chat));
  if (!holdsMessage(chat, m)) notifyAway(m, away, () => desktopActive(hub.desktopAt));
  if (m.type === 'session' && chat.state.session.sessionId) noteSession(chat, chat.state.session.sessionId);
  if (m.type === 'session' && chat === hub.lastViewed) remember(chat);
  if (m.type === 'session') saveWhenNew(chat);
  if (m.type !== 'append') savedChanged(chat);
  if (chat.unnamed && m.type === 'event' && m.event.kind === 'user') nameByFirst(chat, m.event.text);
  const woke = seenRunning(chat, watched(chat.state) || chat.build.helpers.waiting);
  const listed =
    m.type === 'event' ? m.event.kind === 'user' : m.type === 'session' ? listedChanged(chat) : m.type !== 'append';
  if (woke || listed) broadcastLive();
  noteSeen(chat, m).then(
    (changed) => changed && broadcastLive(),
    (err) => log('seen', `could not save the state of ${chat.id}`, err),
  );
}

function noteSession(chat: AgentSession, sessionId: string) {
  const { runtime, account } = chat.state.session;
  provider(chat.driver.provider, runtime).rememberAccount?.(sessionId, account);
  rememberProvider(sessionId, chat.driver.provider, runtime);
  linkPendingSpawn(chat.id, sessionId);
  if (!chat.firstSession) nameChat(chat, sessionId);
  chat.firstSession ??= sessionId;
  const spec = runs.buildFor(chat.id)?.spec;
  if (spec) void linkBuild(chat.cwd, spec, sessionId);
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
  const { sessionId, running, model, provider, pr, mcp, shells } = chat.state.session;
  const key = JSON.stringify([
    sessionId,
    running,
    model,
    provider,
    pr,
    mcp.map((m) => m.status),
    chat.plans.ready,
    waitedFor(shells).length,
  ]);
  if (listedKeys.get(chat) === key) return false;
  listedKeys.set(chat, key);
  return true;
}

// A new chat in a git project gets a worktree of its own; a chat from before that has nothing saved and stays where it is.
async function giveTree(chat: AgentSession, resume: string | undefined, fork: boolean, given?: SavedTree) {
  const saved = given ?? (fork ? undefined : savedTree(resume));
  const repo = saved || (resume && !fork) || chat.driver.unattended ? null : await treeRepo(chat.cwd);
  const from = saved ?? (repo ? { repo } : null);
  if (from)
    chat.tree = new ChatTree(from, chat.cwd, {
      title: () => chat.title || summaryOf(chat).title,
      sessionId: () => chat.state.session.sessionId,
      changed: () => {
        chat.treeChanged();
        watchTree(chat);
      },
      failed: (text) => chat.system(text, true),
      kept: (text) => chat.system(text),
    });
  if (chat.tree?.folder && !chat.tree.own) chat.state.session.workDir = chat.tree.folder;
}

// The files of the chat's worktree are watched in place of the shared folder's.
function watchTree(chat: AgentSession) {
  const open = live.get(chat.id);
  if (!open) return;
  open.watcher.close();
  const dir = chat.codeDir;
  open.watcher = watchFiles(dir, (rel) => chat.noteFile(path.join(dir, rel), 'watcher'));
}

// Removes the worktrees whose work is merged, once their chat has been quiet for a while.
const QUIET_MS = 30 * 60_000;
export async function tidyTrees(now = Date.now()) {
  const open = [...live.values()].map((l) => l.chat).filter((c) => c.tree?.dir);
  const quiet = (c: AgentSession) =>
    !c.tree?.own &&
    !c.state.session.running &&
    !c.state.pending.length &&
    !runs.activeFor(c.id)?.engine &&
    now - lastActive(c) > QUIET_MS;
  for (const chat of open.filter(quiet))
    await chat.tree?.tidy().catch((err) => log('worktree', `could not tidy the worktree of ${chat.id}`, err));
  const used = [...open.map((c) => c.tree?.dir), ...engineFolders()];
  await sweepTrees((dir) => used.some((d) => d && inside(d, dir)));
}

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
  tree?: SavedTree,
  how?: StartHow,
) {
  // The account a chat starts on depends on the limit marks, so a wrong one is cleared first.
  const route = resolveRoute(resume, choice ?? (resume ? undefined : loadSettings().defaultProvider), inherited);
  const p = provider(route.provider, route.runtime);
  await moveOpened(cwd);
  await p.verifyLimits(cwd, resume, account);
  const chat = new AgentSession(cwd, p.driver(cwd, resume, fork, unattended, account), resume ?? null);
  chat.state.session.runtime = route.runtime;
  const gone = !(await isDir(cwd));
  if (!gone && how?.place !== 'project') await giveTree(chat, resume, fork, tree);
  if (gone) chat.state.session.readOnly = true;
  chat.runs = runs;
  chat.transcriptPath = transcriptPath;
  chat.onSubChat = (child, parent, via) =>
    void linkSubChat(child, parent, via)
      .then(async () => {
        await refreshMarks();
        chat.title ||= (await rootTitle(child)) ?? '';
      })
      .catch(() => {
        /* best effort: the sub chat runs fine without the link */
      });
  chat.resumeLine = (id, dir, sessionId, account) => provider(id, route.runtime).resume(dir, sessionId, account);
  chat.title = title;
  // A build that goes again by itself shows its wait instead of Failed.
  const building = runs.list().some((r) => r.kind === 'build' && r.state !== 'done' && r.sessionId === resume);
  chat.failed = Boolean(resume && !fork && !building && endedFailed(resume));
  chat.onIdle = () => learning.later(chat);
  const job = runs.jobOfSession(resume);
  if (job) runs.update(job.id, { chatId: chat.id });
  chat.onJobTurn = (id, failed) => void reviewJob(chat, id, failed);
  chat.startBuild = buildChat;
  chat.approveBuild = approveBuilds;
  chat.startPlan = (slug, how) => startPlan(chat, slug, how);
  chat.builds = chatBuilds(chat);
  chat.phoneAlarm = phoneAlarm;
  chat.lookAtPage = (picture) => lookAtPage(chat.id, picture);
  await chat.loadHistory();
  if (resume && !fork) {
    chat.mode.load(resume);
    await takeBuilds(chat);
    chat.plans.load();
    chat.review.load(resume);
  }
  if (how) setHow(chat, how);
  chat.onMessage((m) => onChatMessage(chat, m));
  if (!resume || fork) chat.start();
  const watched = chat.codeDir;
  const watcher = gone
    ? { close: () => undefined }
    : watchFiles(watched, (rel) => chat.noteFile(path.join(watched, rel), 'watcher'));
  live.set(chat.id, { chat, watcher });
  if (!gone) void chat.readTree();
  broadcastLive();
  return chat;
}

export function closeChat(chat: AgentSession) {
  learning.forget(chat.id);
  chat.close();
  seenRunning(chat, false);
  live.get(chat.id)?.watcher.close();
  live.delete(chat.id);
  hub.chatClosed(chat);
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
export async function openSaved(asked: string) {
  const sessionId = await latestOf(asked);
  const open = bySession(sessionId);
  if (open) return open;
  const pending = opening.get(sessionId) ?? resumeSaved(sessionId).finally(() => opening.delete(sessionId));
  opening.set(sessionId, pending);
  return pending;
}

async function resumeSaved(sessionId: string) {
  const archived = await archivedAs(sessionId);
  // A packed chat gets its messages back to be read, with those of its earlier sessions.
  if (archived) await readable(await groupOf(sessionId));
  const info = await savedChat(sessionId);
  if (!info) throw new Error('Session not found');
  if (!info.cwd) throw new Error('This session has no folder recorded, so it cannot be resumed');
  const tree = savedTree(sessionId);
  if (tree && !archived) await reviveTree(tree).catch((err) => log('worktree', 'could not put back a worktree', err));
  // A forked transcript still names the folder it was copied from.
  const dir = path.resolve((tree?.own && tree.dir) || info.cwd);
  // A chat whose folder is gone opens read-only, so its transcript stays readable.
  if ((await isDir(dir)) && dir !== PROJECT && !allowedFolder(dir))
    throw new Error(`Not a workspace folder: ${info.cwd}`);
  const title = (await rootTitle(sessionId)) ?? info.title;
  const chat = await createChat(dir, sessionId, title);
  if (title === UNNAMED && !archived) startsHere(chat);
  if (archived) chat.setSession({ readOnly: true, archived });
  return chat;
}

// An archived chat that is open to read can be written in again.
export async function restored(sessions: string[]) {
  for (const { chat } of [...live.values()]) {
    const { sessionId, archived } = chat.state.session;
    if (!archived || !sessionId || !sessions.includes(sessionId)) continue;
    const tree = savedTree(sessionId);
    if (tree) await reviveTree(tree).catch((err) => log('worktree', 'could not put back a worktree', err));
    const gone = !(await isDir(chat.cwd));
    if (!gone) watchTree(chat);
    chat.setSession({ readOnly: gone, archived: null });
    if (!gone && viewers(chat)) chat.start();
  }
  broadcastLive();
}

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
  tree?: SavedTree,
  how?: StartHow,
) {
  const dir = path.resolve(cwd);
  if (dir !== from?.cwd && dir !== PROJECT && !allowedFolder(dir)) throw new Error(`Not a workspace folder: ${dir}`);
  if (!(await isDir(dir))) throw new Error(`Folder no longer exists: ${dir}`);
  if (!fork) return createChat(dir, undefined, '', false, choice, undefined, account, inherited, tree, how);
  // A side chat starts untitled, so its first question names it.
  const chat = await createChat(dir, fork, '', true, choice);
  chat.titleFrom = chat.state.events.length;
  return chat;
}

type NewRequest = Extract<HostRequest, { op: 'new' }>;

// An Ask sent again with the same id, also while the first is still starting, gets the chat that has its question.
const asking = new Map<string, Promise<string>>();
export async function newInFolder(req: NewRequest) {
  const { id } = req;
  if (!id) return startIn(req);
  const asked = [...live.values()].find(({ chat }) => chat.log.get(id));
  if (asked) return asked.chat.id;
  const starting = asking.get(id) ?? startIn(req).finally(() => asking.delete(id));
  asking.set(id, starting);
  return starting;
}

// A new chat on Claude plans its builds and runs them on the engine.
const onClaude = (choice?: Provider) => (choice ?? loadSettings().defaultProvider) === 'claude';

async function startModel(chat: AgentSession, model?: string) {
  if (chat.state.session.runtime === 'openrouter-native' && model !== undefined) await chat.setModel(model);
  else applyInitialModel(chat, model);
}

async function startIn(asked: NewRequest) {
  const from = live.get(asked.from)?.chat;
  const how = asked.how && (await howIn(asked.cwd, asked.how));
  const req = { ...asked, model: asked.model ?? how?.model, text: asked.text && howText(asked.text, how) };
  const build = req.text && !req.fork && !req.upTo ? parseBuild(req.text) : null;
  if (req.text && build && build !== 'usage' && !onClaude(req.provider)) return startBuildIn(req, req.text, build, how);
  const chat =
    req.upTo && from
      ? await goOnFrom(from, req.upTo)
      : await newChat(req.cwd, from, req.fork, req.provider, undefined, undefined, undefined, how);
  if (how) await keepHow(req.cwd, how);
  await startModel(chat, req.model);
  if (req.text && build && onEngine(chat)) void typedBuild(chat, req.text, build, req.id ?? randomUUID());
  else if (req.text) chat.prompt(req.text, req.id).catch((err) => chat.system(`Not sent: ${errText(err)}`, true));
  return chat.id;
}

// A build edits from its first task and its helpers branch from its folder, so it runs in a worktree from the start, unless
// you chose to work in the project.
async function startBuildIn(req: NewRequest, text: string, args: BuildArgs, how?: StartHow) {
  const name = args.spec ? path.basename(args.spec, '.md') : args.request;
  const tree = how?.place === 'project' ? null : await ownTree(req.cwd, name);
  const from = live.get(req.from)?.chat;
  // It writes its spec first, so a typed /build does not start in Plan.
  const works = how && { ...how, start: 'build' as const };
  const cwd = tree?.cwd ?? req.cwd;
  const chat = await newChat(cwd, from, undefined, req.provider, undefined, undefined, tree?.saved, works);
  if (how) await keepHow(req.cwd, how);
  await startModel(chat, req.model);
  chat.build.start(text, args, req.id);
  return chat.id;
}

// /build typed in a chat that works in the shared folder's worktree scheme: the build goes on in a copy of the chat that
// runs in a worktree of its own. False when this chat runs the build itself.
export function buildApart(chat: AgentSession, text: string, args: BuildArgs, id: string) {
  if (!chat.tree || chat.tree.own || runs.buildFor(chat.id)) return false;
  chat.pushEvent({ id, kind: 'user', text, at: Date.now() });
  startApart(chat, text, args).then(
    (copy) =>
      chat.system('Started the build in a new chat', false, undefined, copy.state.session.sessionId ?? undefined),
    (err) => chat.system(`Build not started: ${errText(err)}`, true),
  );
  return true;
}

async function startApart(chat: AgentSession, text: string, args: BuildArgs) {
  const name = args.spec ? path.basename(args.spec, '.md') : firstSentence(args.request, 70);
  const made = await ownTree(chat.cwd, name);
  if (!made) throw new Error('this folder has no git project');
  const parent = chat.state.session.sessionId;
  const talked = chat.state.events.some((e) => e.kind === 'result');
  const { provider: choice, account } = chat.driver;
  const { runtime, model, effort } = chat.state.session;
  let copy: AgentSession;
  if (talked && parent && chat.driver.capabilities.forkAt && runtime !== 'openrouter-native') {
    const sessionId = await chat.forkAt(null, name);
    rememberProvider(sessionId, choice, runtime);
    await saveTree(sessionId, made.saved);
    copy = await createChat(made.cwd, sessionId, name, false, choice, undefined, account, undefined, made.saved);
  } else copy = await createChat(made.cwd, undefined, '', false, choice, undefined, account, runtime, made.saved);
  if (model) await copy.setModel(model);
  if (effort) void copy.setEffort(effort);
  if (parent) {
    if (!copy.state.session.sessionId) pendingSpawns.set(copy.id, parent);
    else void linkSpawned(copy.state.session.sessionId, parent);
    copy.spawnedBy = parent;
  }
  copy.build.start(text, args);
  return copy;
}

// The saved name of a chat that goes on from another one, until its first message.
const UNNAMED = 'New chat';

function startsHere(chat: AgentSession, from?: string) {
  chat.title = '';
  chat.titleFrom = chat.state.events.length;
  chat.unnamed = true;
  const line = { id: randomUUID(), kind: 'system', text: 'New chat from here', at: Date.now(), starts: true } as const;
  chat.pushEvent({ ...line, ...(from && { from }) });
}

function nameByFirst(chat: AgentSession, text: string) {
  chat.unnamed = false;
  const { sessionId } = chat.state.session;
  // You can have given it a name already.
  if (chat.title || !sessionId) return;
  chat.title = chatTitle(text);
  renameChat(sessionId, chat.title).catch((err) => log('chat', `could not save the name of ${chat.id}`, err));
}

// A new chat with everything up to and with a reply. The chat it comes from stays as it is.
async function goOnFrom(from: AgentSession, replyId: string) {
  const chat = await copyOf(from, await from.forkAt(replyId, UNNAMED, await wholeChat(from)), '');
  startsHere(chat, from.state.session.sessionId ?? undefined);
  return chat;
}

async function copyOf(from: AgentSession, sessionId: string, title: string) {
  rememberProvider(sessionId, from.driver.provider, from.state.session.runtime);
  // A fork starts from what its parent has committed, in a worktree of its own.
  const parentDir = from.tree?.own ? undefined : from.tree?.dir;
  const branch = parentDir && (await safeGit(parentDir, ['rev-parse', 'HEAD'])).trim();
  const repo = await treeRepo(from.cwd);
  const tree = repo ? { repo, ...(branch && { from: branch, old: [parentDir] }) } : undefined;
  if (tree) await saveTree(sessionId, tree);
  return createChat(from.cwd, sessionId, title, false, from.driver.provider);
}

export function subtask(chat: AgentSession, text: string, task: string, id: string) {
  chat.pushEvent({ id, kind: 'user', text, at: Date.now() });
  if (!task) return chat.system('Usage: /subtask <task>');
  if (!chat.driver.capabilities.forkAt) return chat.system('This chat cannot start a subtask', true);
  const name = firstSentence(task, 70);
  const copied = async () => copyOf(chat, await chat.forkAt(null, name), name);
  copied().then(
    (copy) => {
      copy.system(
        `Copied from ${chat.title || 'this chat'}`,
        false,
        undefined,
        chat.state.session.sessionId ?? undefined,
      );
      const parent = chat.state.session.sessionId;
      const child = copy.state.session.sessionId;
      copy.sideOf = parent;
      if (parent && child)
        void linkSide(child, parent).catch(() => {
          /* best effort: the side chat runs fine without the link to its parent */
        });
      copy.prompt(task).catch((err) => copy.system(`Not sent: ${errText(err)}`, true));
      chat.system('Started the subtask in a new chat', false, undefined, child ?? undefined);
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
  if (!reuse) await startModel(chat, model);
  chat.prompt(text).catch((err) => chat.system(`Not sent: ${errText(err)}`, true));
  return chat.id;
}

// Build chat id -> session id of the chat that started it, until the build chat's first session id is known.
export const pendingSpawns = new Map<string, string>();

// A build that cannot start leaves no chat and no worktree.
function dropBuild(chat: AgentSession) {
  closeChat(chat);
  void chat.tree?.tidy().catch((err) => log('worktree', 'could not remove an unused worktree', err));
}

// The start_build tool: a new chat in the project runs the build, so the calling chat keeps its context.
// from is the calling chat's session id.
export async function buildChat(cwd: string, line: string, from?: string | null) {
  const args = parseBuild(line);
  if (!args || args === 'usage') throw new Error('Give a request or a spec');
  // The build runs on the calling chat's provider, account and effort.
  const caller = from ? bySession(from) : undefined;
  if (onClaude(caller?.driver.provider)) throw new Error('a Claude chat plans its build with write_plan');
  const tree = await ownTree(cwd, args.spec ? path.basename(args.spec, '.md') : args.request);
  const chat = await newChat(
    tree?.cwd ?? cwd,
    undefined,
    undefined,
    caller?.driver.provider,
    caller?.driver.account,
    caller?.state.session.runtime,
    tree?.saved,
  );
  if (caller?.state.session.effort) void chat.setEffort(caller.state.session.effort);
  const blocked =
    chat.driver.capabilities.builds !== false
      ? await chat.driver.buildBlocked?.()
      : 'builds are unavailable in this chat';
  if (blocked) {
    dropBuild(chat);
    throw new Error(blocked);
  }
  // A spec build over the weekly cap would end before its first task, so it is not started.
  const week = args.spec
    ? latestSample(chat.driver.provider === 'claude' ? chat.driver.account : chat.driver.provider)?.week?.pct
    : undefined;
  if (week != null && week >= BUILD_CAP_PCT) {
    dropBuild(chat);
    throw new Error(`weekly usage is ${week}%, and builds stop at ${BUILD_CAP_PCT}%`);
  }
  if (from) {
    pendingSpawns.set(chat.id, from);
    chat.spawnedBy = from;
  }
  chat.build.start(line, args);
  return chat.id;
}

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
  const left = paused.flatMap(({ c, run }) => {
    const open = c.build.designActs.approve();
    return open ? [`${run.title}: ${open}`] : [];
  });
  const text = `Approved: ${paused.map(({ run }) => run.title).join('; ')}`;
  return left.length ? `${text}. Still waiting, ${left.join('; ')}` : text;
}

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
    .catch((err) => runs.end(runId, errText(err).split('\n')[0], true));
  return chat.id;
}

export async function reviewJob(_chat: AgentSession, id: string, failed: boolean) {
  const run = runs.get(id);
  if (!run) return;
  try {
    const { cwd, env } = await runWorktree(run);
    if (await hasWork(cwd, env)) return runs.update(id, { state: 'paused', why: READY, review: 'pending' });
    if (failed) return runs.end(id, 'Failed', true);
    const settings = run.repo ? await changedSettings(run.repo, cwd, env) : [];
    if (settings.length) return runs.end(id, `No changes. The worktree stays: it has a changed ${settings.join(', ')}`);
    await dropJobRun(id, 'No changes');
  } catch (err) {
    console.error(`could not review job run ${id}: ${errText(err)}`);
    runs.end(id, errText(err).split('\n')[0], true);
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

export async function reviseRun(id: string, text: string) {
  const run = runs.get(id);
  if (run?.review !== 'pending') throw new Error('The run is not waiting for review');
  await restoreSessions(await groupOf(run.sessionId));
  const chat = await openSaved(run.sessionId);
  runs.update(id, { chatId: chat.id, state: 'running', why: '', review: undefined });
  chat.prompt(text).catch((err) => runs.end(id, errText(err).split('\n')[0], true));
}

// A call from the chat's stdio tool server runs with the chat's own context, so an unattended chat's refusals apply.
export const chatTool = (chat: AgentSession, name: string, args: unknown) =>
  callTool(
    name,
    args,
    {
      cwd: chat.cwd,
      chatId: chat.state.session.sessionId,
      provider: chat.driver.provider,
      host: chat,
      unattended: chat.driver.unattended,
    },
    toolsFor(Boolean(chat.task)),
  );

hub.openSaved = openSaved;
