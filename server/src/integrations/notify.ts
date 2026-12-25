import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMuted } from '../agent/mutes.js';
import { STEP_FROM } from '../../../shared/build/build.js';
import { pushNtfy } from '../../../shared/node/ntfy.js';
import { type PushExtra, view } from '../../../shared/node/pushPayload.js';
import type { ChatRun, LiveChat, PendingPermission, ServerMessage } from '../../../shared/protocol.js';
import { stripRound } from '../../../shared/workspace/edits.js';
import { providerLabel } from '../../../shared/workspace/providers.js';

const last = new Map<string, { at: number; key: string }>();
const FIFO = path.join(os.homedir(), '.mekk/notify.fifo');
// biome-ignore lint/style/noProcessEnv: only the link in a notification; tests clear both ports
export const APP = `http://localhost:${process.env.AGENTVIEW_PORT ?? process.env.PORT ?? 7777}`;

// The question and the first line of what it is about.
function permissionLine({ title, toolName, detail: about, input }: PendingPermission) {
  if (toolName === 'ExitPlanMode') return title;
  const what = typeof input.command === 'string' ? input.command : about;
  return `${title} ${what?.trim().split('\n')[0] ?? ''}`.trim();
}

function detail(m: ServerMessage) {
  if (m.type === 'pending')
    return m.request.kind === 'question'
      ? (m.request.questions[0]?.question ?? 'The agent has a question')
      : permissionLine(m.request);
  if (m.type === 'event' && m.event.kind === 'result')
    return stripRound(m.event.text).trim().split('\n')[0] || 'Turn ended';
  return null;
}

const ofChat = (chat: LiveChat) => ({
  target: { type: 'chat' as const, id: chat.id },
  ...(chat.sessionId && { sessionId: chat.sessionId }),
});

function awayExtra(m: ServerMessage, chat: LiveChat): PushExtra {
  if (m.type === 'pending') return { kind: 'needs', ...ofChat(chat), request: m.request };
  return {
    kind: chat.failed ? 'failed' : 'finished',
    ...ofChat(chat),
    ...(chat.run && { inRun: true }),
    ...(m.type === 'event' && { at: m.event.at }),
  };
}

const VERB = { needs: 'needs you', finished: 'finished', failed: 'failed' };

export function notifyAway(m: ServerMessage, away: () => LiveChat | null, desktopActive: () => boolean = () => false) {
  const body = detail(m);
  if (body === null) return;
  const chat = away();
  if (!chat) return;
  // It goes on when the command ends, and that turn says it is finished.
  if (m.type !== 'pending' && chat.commands && !chat.failed) return;
  const kind = m.type === 'pending' ? 'needs' : 'finished';
  const key = m.type === 'pending' ? `needs:${m.request.id}` : kind;
  const prev = last.get(`${chat.id}:${kind}`);
  if (prev && prev.key === key && Date.now() - prev.at < 30_000) return;
  last.set(`${chat.id}:${kind}`, { at: Date.now(), key });
  const extra = awayExtra(m, chat);
  const title = `${providerLabel(chat.provider)} ${VERB[extra.kind]} in ${path.basename(chat.cwd)}`;
  const asks = m.type === 'pending' && m.request.kind === 'permission';
  const line = (asks ? body : body.split(/(?<=[.!?])\s|\n/)[0]).slice(0, 200);
  post(title, chat.title, line, extra, `${APP}/?chat=${chat.id}`, !desktopActive());
}

export function notifyRunEnded(run: ChatRun, repo: string, push: boolean, failed: boolean) {
  const title = `${run.kind === 'build' ? 'Build' : 'Job'} ended`;
  const extra: PushExtra = {
    kind: failed ? 'failed' : 'finished',
    target: { type: 'chat', id: run.chatId },
    run: run.id,
    ...(run.sessionId && { sessionId: run.sessionId }),
    ...(run.endedAt && { at: run.endedAt }),
  };
  post(`${title}${repo ? ` in ${repo}` : ''}`, run.title, run.why, extra, `${APP}/?chat=${run.chatId}`, push);
}

// A run that stopped for you. Its chat's own push already told of an open request or a failed turn, and on the Mac the
// end of the turn has shown a notification.
export function notifyRunNeeds(run: ChatRun, chat?: LiveChat) {
  if (chat && (chat.pending > 0 || chat.failed)) return;
  const repo = path.basename(chat?.cwd ?? run.cwd ?? '');
  const title = `${run.kind === 'build' ? 'Build' : 'Job'} needs you${repo ? ` in ${repo}` : ''}`;
  const why = (run.asked && run.rounds.at(-1)?.line) || run.why;
  void push(title, run.title, why, `${APP}/?chat=${run.chatId}`, '', {
    kind: 'needs',
    target: { type: 'chat', id: run.chatId },
    run: run.id,
    ...(run.sessionId && { sessionId: run.sessionId }),
  });
}

// A task of a build on the engine, or its check command, waits for you. The phone shows the answers as buttons.
export function notifyBuildNeeds(run: ChatRun, question: NonNullable<PushExtra['question']>, chat?: LiveChat) {
  const repo = path.basename(chat?.cwd ?? run.cwd ?? '');
  // The final check has a number no task has.
  const text = question.check || question.task > STEP_FROM ? question.text : `Task ${question.task}: ${question.text}`;
  void push(`Build needs you${repo ? ` in ${repo}` : ''}`, run.title, text, `${APP}/?chat=${run.chatId}`, '', {
    kind: 'needs',
    target: { type: 'chat', id: run.chatId },
    run: run.id,
    ...(run.sessionId && { sessionId: run.sessionId }),
    question,
  });
}

// What a build waits for you with, without answers on the notification itself.
export function notifyBuildWaits(run: ChatRun, text: string, chat?: LiveChat) {
  const repo = path.basename(chat?.cwd ?? run.cwd ?? '');
  void push(`Build needs you${repo ? ` in ${repo}` : ''}`, run.title, text, `${APP}/?chat=${run.chatId}`, '', {
    kind: 'needs',
    target: { type: 'chat', id: run.chatId },
    run: run.id,
    ...(run.sessionId && { sessionId: run.sessionId }),
  });
}

export const notice = (kind: PushExtra['kind'], id: 'sessions' | 'mordin' = 'sessions'): PushExtra => ({
  kind,
  target: view(id),
});

// Nothing goes out for a muted chat. Sent when the mutes cannot be read.
async function silenced({ sessionId }: PushExtra) {
  return !!sessionId && (await isMuted(sessionId).catch(() => false));
}

const push: typeof pushNtfy = async (title, subtitle, body, url, actions, extra) =>
  !(await silenced(extra)) && pushNtfy(title, subtitle, body, url, actions, extra);

export function post(
  title: string,
  subtitle: string,
  body: string,
  extra: PushExtra,
  url = `${APP}/?view=chats`,
  toPhone = true,
) {
  void silenced(extra).then((quiet) => {
    if (quiet) return;
    if (toPhone) void pushNtfy(title, subtitle, body, url, '', extra);
    banner(title, subtitle, body, url);
  });
}

// A macOS notification from the menu bar app, so it has Mekk's icon and a click opens Mekk.
export function banner(title: string, subtitle: string, body: string, url = `${APP}/?view=chats`) {
  if (process.platform !== 'darwin') return;
  try {
    const fd = fs.openSync(FIFO, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
    try {
      fs.writeSync(fd, `${JSON.stringify({ title, subtitle, body, url })}\n`);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // The notifier app may not be running or its pipe may be missing: a push to the phone still goes out.
  }
}

export const STALL_MS = 10 * 60_000;
export const BUILD_STALL_MS = 8 * 60_000;

// A chat with only requests you put off waits for you, so it is not stuck.
export const watched = (s: { session: { running: boolean }; pending: { until?: number }[] }) =>
  s.pending.length ? s.pending.some((r) => !r.until) : s.session.running;

export function stallWatch(
  onStall: (id: string) => void,
  every = 60_000,
  limit: (id: string) => number = () => STALL_MS,
) {
  const at = new Map<string, number>();
  const stalled = new Set<string>();
  setInterval(() => {
    for (const [id, t] of at) {
      if (stalled.has(id) || Date.now() - t < limit(id)) continue;
      stalled.add(id);
      onStall(id);
    }
  }, every).unref();
  return {
    seen(id: string, running: boolean) {
      if (running) at.set(id, Date.now());
      else at.delete(id);
      return stalled.delete(id);
    },
    stalled: (id: string) => stalled.has(id),
  };
}

export type OpenTool = { name: string; since: number };

export function stallReason(
  chat: Pick<LiveChat, 'ask'> & { openTool?: OpenTool },
  lastEvent: number,
  now = Date.now(),
) {
  const minutes = (since: number) => Math.floor((now - since) / 60_000);
  if (chat.ask) return `Waiting for your approval: ${chat.ask}`;
  if (chat.openTool) return `Running ${chat.openTool.name} for ${minutes(chat.openTool.since)} minutes`;
  return `No output for ${minutes(lastEvent)} minutes`;
}

export function stallBody(
  chat: Pick<LiveChat, 'ask' | 'lastActive'>,
  openTool: OpenTool | undefined,
  build?: { stalled(): void },
) {
  const retry = !!build && !chat.ask;
  if (retry) build.stalled();
  return (
    stallReason({ ask: chat.ask, openTool }, chat.lastActive) +
    (retry ? '; the build step was stopped and is retried' : '')
  );
}

export function notifyStall(chat: LiveChat, body: string, viewers: number, desktopActive: boolean) {
  if (viewers > 0) return;
  post(
    `${providerLabel(chat.provider)} is quiet in ${path.basename(chat.cwd)}`,
    chat.title,
    body,
    { kind: 'needs', ...ofChat(chat) },
    `${APP}/?chat=${chat.id}`,
    !desktopActive,
  );
}
