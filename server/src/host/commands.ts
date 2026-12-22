import type { ClientMessage } from '../../../shared/protocol.js';
import { errText } from '../../../shared/util.js';
import type { AgentSession } from '../session/session.js';
import { parseTries } from '../workspace/tries.js';
import { parseBuild } from '../../../shared/build/build.js';
import { keepTry, runTries, sendToTries } from './tries.js';
import { subtask } from './chats.js';
import { parseSubtask } from '../session/commands.js';
import { randomUUID } from 'node:crypto';

type Msg<T extends ClientMessage['type']> = Extract<ClientMessage, { type: T }>;

const shortId = (id: unknown) => (typeof id === 'string' ? id.slice(0, 64) : undefined);

const notSent = (chat: AgentSession, sent: Promise<unknown>) =>
  void sent.catch((err) => chat.system(`Not sent: ${errText(err)}`, true));

function promptCommand(chat: AgentSession, msg: Msg<'prompt'>) {
  if (typeof msg.text !== 'string') return;
  const id = shortId(msg.id);
  if (triesCommand(chat, msg.text, id)) return;
  // The composer sends steer to stop Claude; a prompt during a run (Fix, Compact) waits its turn.
  notSent(chat, chat.prompt(msg.text, id, msg.voice === true));
}

function triesCommand(chat: AgentSession, text: string, id: string | undefined) {
  // Sent again by a client that did not hear the first one arrive.
  if (id && chat.log.get(id)) return true;
  const task = parseSubtask(text);
  if (task !== null) {
    subtask(chat, text, task, id ?? randomUUID());
    return true;
  }
  const build = parseBuild(text);
  if (build) chat.build.start(text, build, id);
  const tries = build ? null : parseTries(text);
  if (tries) runTries(chat, text, tries, id);
  return Boolean(tries || build);
}

function queueCommand(chat: AgentSession, msg: Msg<'queue'>) {
  if (typeof msg.text !== 'string' || triesCommand(chat, msg.text, shortId(msg.id))) return;
  notSent(chat, chat.queueNext(msg.text, shortId(msg.id), msg.voice === true));
}

function sendNowCommand(chat: AgentSession, msg: Msg<'send_now'>) {
  if (typeof msg.id === 'string') void chat.sendNow(msg.id);
}

function steerCommand(chat: AgentSession, msg: Msg<'steer'>) {
  if (typeof msg.text !== 'string' || triesCommand(chat, msg.text, shortId(msg.id))) return;
  notSent(chat, chat.steer(msg.text, shortId(msg.id)));
}

function setModelCommand(chat: AgentSession, msg: Msg<'set_model'>) {
  chat.setModel(msg.model).catch((err) => chat.system(`Could not set the model: ${errText(err)}`));
}

// Chat-level commands from a client. The ones whose failure the client should hear about return their promise.
// biome-ignore lint/suspicious/noConfusingVoidType: it forwards handlers that return void or a promise, and main.ts awaits either
export function command(chat: AgentSession, msg: ClientMessage): Promise<unknown> | void {
  switch (msg.type) {
    case 'prompt':
      return promptCommand(chat, msg);
    case 'queue':
      return queueCommand(chat, msg);
    case 'send_now':
      return sendNowCommand(chat, msg);
    case 'unqueue':
      return chat.unqueue(String(msg.id));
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
      );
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
      return chat.review.act(
        String(msg.id),
        msg.action === 'undo' ? 'undo' : 'keep',
        typeof msg.file === 'string' ? msg.file : undefined,
        typeof msg.hunk === 'number' ? msg.hunk : undefined,
      );
    case 'run':
      return chat.runControl(String(msg.run), msg.op);
    case 'tries_send':
      return sendToTries(msg.run, String(msg.text));
    case 'tries_keep':
      return keepTry(msg.run, Number(msg.n));
    case 'interrupt':
      console.log(`stop from a client: chat ${chat.id}`);
      return void chat.interrupt();
    case 'rewind':
      return chat.rewind(String(msg.id));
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
