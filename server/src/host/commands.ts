import type { ClientMessage } from '../../../shared/protocol.js';
import { errText } from '../../../shared/util.js';
import { ARCHIVED, type AgentSession } from '../session/session.js';
import { parseBuild, parsePause } from '../../../shared/build/build.js';
import { buildApart, subtask } from './chats.js';
import { wholeChat } from './find.js';
import { controlRun, onEngine, toTask, typedBuild, typedPause } from './builds.js';
import { specComments } from '../session/build/specComments.js';
import { parseSubtask } from '../session/commands.js';
import { randomUUID } from 'node:crypto';

type Msg<T extends ClientMessage['type']> = Extract<ClientMessage, { type: T }>;

const shortId = (id: unknown) => (typeof id === 'string' ? id.slice(0, 64) : undefined);

const idsOf = (ids: unknown) => (Array.isArray(ids) ? ids.map(String) : []);

const notSent = (chat: AgentSession, sent: Promise<unknown>, id: string | undefined) =>
  void sent.catch((err) => chat.unsent(`Not sent: ${errText(err)}`, id));

function promptCommand(chat: AgentSession, msg: Msg<'prompt'>) {
  if (typeof msg.text !== 'string') return;
  const id = shortId(msg.id);
  if (ownCommand(chat, msg.text, id, msg.voice === true)) return;
  // The composer sends steer to stop Claude; a prompt during a run (Fix, Compact) waits its turn.
  notSent(chat, chat.prompt(msg.text, id, msg.voice === true), id);
}

// What you can do in the session of a build's task: answer its requests, look and stop a helper. Words for it go through the
// build, and the rest would end or change a turn the build counts on.
const IN_TASK: ClientMessage['type'][] = [
  'answer',
  'permission',
  'later',
  'allow_blocked',
  'stop_task',
  'usage',
  'context_usage',
  'mcp_status',
];

function taskCommand(chat: AgentSession, msg: ClientMessage) {
  if ((msg.type === 'prompt' || msg.type === 'queue' || msg.type === 'steer') && typeof msg.text === 'string')
    toTask(chat, msg.text, shortId(msg.id));
  else if (!IN_TASK.includes(msg.type)) throw new Error('This is a task of a build. Write to it, or pause its build');
  else return chatCommand(chat, msg);
}

// An archived chat is only read, so its agent never starts. What a client asks for by itself is left out quietly.
function archivedCommand(chat: AgentSession, msg: ClientMessage) {
  if (msg.type === 'prompt' || msg.type === 'queue' || msg.type === 'steer') chat.unsent(ARCHIVED, shortId(msg.id));
  else if (!['mcp_status', 'usage', 'context_usage'].includes(msg.type)) throw new Error(ARCHIVED);
}

// What the host runs itself: /subtask, /build and a typed request to pause a build.
function ownCommand(chat: AgentSession, text: string, id: string | undefined, voice = false) {
  // Sent again by a client that did not hear the first one arrive.
  if (id && chat.log.get(id)) return true;
  const task = parseSubtask(text);
  if (task !== null) {
    subtask(chat, text, task, id ?? randomUUID());
    return true;
  }
  if (pauseCommand(chat, text, id, voice)) return true;
  if (/^approve\b/i.test(text.trim()) && chat.build.designActs.typedApproval(text, id)) return true;
  return buildCommand(chat, text, id);
}

function pauseCommand(chat: AgentSession, text: string, id: string | undefined, voice: boolean) {
  const pause = parsePause(text);
  if (!pause) return false;
  if (typedPause(chat, text, pause, id ?? randomUUID())) return true;
  if (!chat.runs.buildFor(chat.id)) return false;
  notSent(chat, chat.build.askedToPause(text, pause, id, voice), id);
  return true;
}

function buildCommand(chat: AgentSession, text: string, id: string | undefined) {
  const build = parseBuild(text);
  if (build && onEngine(chat)) {
    notSent(chat, typedBuild(chat, text, build, id ?? randomUUID()), id);
    return true;
  }
  // Any other Claude chat only has a build of its own when that one is from before the engine.
  if (build && chat.driver.provider === 'claude' && !chat.runs.buildFor(chat.id)) {
    chat.pushEvent({ id: id ?? randomUUID(), kind: 'user', text, at: Date.now() });
    chat.system('Builds are unavailable in this chat', true);
    return true;
  }
  if (build && build !== 'usage' && buildApart(chat, text, build, id ?? randomUUID())) return true;
  if (build) chat.build.start(text, build, id);
  return Boolean(build);
}

function queueCommand(chat: AgentSession, msg: Msg<'queue'>) {
  if (typeof msg.text !== 'string' || ownCommand(chat, msg.text, shortId(msg.id), msg.voice === true)) return;
  notSent(chat, chat.queueNext(msg.text, shortId(msg.id), msg.voice === true), shortId(msg.id));
}

function sendNowCommand(chat: AgentSession, msg: Msg<'send_now'>) {
  if (typeof msg.id === 'string') void chat.sendNow(msg.id);
}

function steerCommand(chat: AgentSession, msg: Msg<'steer'>) {
  if (typeof msg.text !== 'string' || ownCommand(chat, msg.text, shortId(msg.id))) return;
  notSent(chat, chat.steer(msg.text, shortId(msg.id)), shortId(msg.id));
}

function setModelCommand(chat: AgentSession, msg: Msg<'set_model'>) {
  chat.setModel(msg.model).catch((err) => chat.system(`Could not set the model: ${errText(err)}`));
}

function reviewCommand(chat: AgentSession, msg: Msg<'review'>) {
  const action = msg.action === 'undo' || msg.action === 'back' ? msg.action : 'keep';
  const file = typeof msg.file === 'string' ? msg.file : undefined;
  return chat.review.act(String(msg.id), action, file, typeof msg.hunk === 'number' ? msg.hunk : undefined);
}

// Chat-level commands from a client. The ones whose failure the client should hear about return their promise.
// biome-ignore lint/suspicious/noConfusingVoidType: it forwards handlers that return void or a promise, and main.ts awaits either
export function command(chat: AgentSession, msg: ClientMessage): Promise<unknown> | void {
  if (chat.archived) return archivedCommand(chat, msg);
  return chat.task ? taskCommand(chat, msg) : chatCommand(chat, msg);
}

// biome-ignore lint/suspicious/noConfusingVoidType: as command()
function chatCommand(chat: AgentSession, msg: ClientMessage): Promise<unknown> | void {
  switch (msg.type) {
    case 'prompt':
      return promptCommand(chat, msg);
    case 'queue':
      return queueCommand(chat, msg);
    case 'send_now':
      return sendNowCommand(chat, msg);
    case 'unqueue':
      return chat.unqueue(String(msg.id));
    case 'unqueue_all':
      return chat.waiting.removeAll(idsOf(msg.ids));
    case 'requeue':
      return chat.waiting.bringBack(idsOf(msg.ids));
    case 'change_queued':
      return chat.waiting.change(String(msg.id), String(msg.text));
    case 'steer':
      return steerCommand(chat, msg);
    case 'answer':
      return void chat.approvals.answerQuestion(msg.id, msg.answers);
    case 'permission':
      return void chat.answerPermission(
        msg.id,
        msg.allow,
        msg.always,
        typeof msg.note === 'string' ? msg.note : undefined,
        msg.read === true,
        typeof msg.changes === 'boolean' ? msg.changes : undefined,
      );
    case 'later':
      return chat.approvals.later(String(msg.id), Number(msg.until));
    case 'retry':
      return chat.retryLast();
    case 'allow_blocked':
      return chat.allowBlocked(String(msg.id));
    case 'set_model':
      return setModelCommand(chat, msg);
    case 'set_effort':
      return chat.setEffort(String(msg.effort));
    case 'set_output_style':
      return chat.setOutputStyle(String(msg.style));
    case 'set_account':
      return void chat.setAccount(String(msg.account));
    case 'set_permission_mode':
      return void chat.setPermissionMode(msg.mode);
    case 'set_review':
      return chat.setReview(Boolean(msg.on));
    case 'set_dirs':
      return chat.setDirs(Array.isArray(msg.dirs) ? msg.dirs.map(String) : []);
    case 'review':
      return reviewCommand(chat, msg);
    case 'bring_back':
      return chat.review.bringBack(String(msg.id), Array.isArray(msg.over) ? msg.over.map(String) : []);
    case 'run':
      return controlRun(chat, String(msg.run), msg.op).then((done) => {
        if (!done) chat.runControl(String(msg.run), msg.op);
      });
    case 'comments':
      return specComments(chat, msg);
    case 'interrupt':
      console.log(`stop from a client: chat ${chat.id}`);
      return void chat.stop();
    case 'rewind':
      return wholeChat(chat).then((events) => chat.back.go(String(msg.id), events));
    case 'undo_rewind':
      return chat.back.undo();
    case 'stop_task':
      return chat.stopTask(String(msg.toolUseId));
    case 'clear_shells':
      return chat.clearShells();
    case 'mcp_status':
      return void chat.mcp.refresh();
    case 'usage':
      return void chat.refreshUsage();
    case 'context_usage':
      return void chat.loadContextUsage();
    case 'mcp_reconnect':
      return void chat.mcp.reconnect(String(msg.name));
    case 'mcp_toggle':
      return void chat.mcp.toggle(String(msg.name), Boolean(msg.enabled));
  }
}
