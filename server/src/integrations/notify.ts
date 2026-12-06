import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson } from '../../../shared/node/json.js';
import type { ChatRun, LiveChat, ServerMessage } from '../../../shared/protocol.js';
import { stripRound } from '../../../shared/workspace/edits.js';
import { providerLabel } from '../../../shared/workspace/providers.js';

const last = new Map<string, { at: number; key: string }>();
const FIFO = path.join(os.homedir(), '.agentview/notify.fifo');
const OBSERVE = path.join(os.homedir(), '.agentview/observe.json');
export const APP = `http://localhost:${process.env.AGENTVIEW_PORT ?? process.env.PORT ?? 7777}`;

function detail(m: ServerMessage) {
  if (m.type === 'pending')
    return m.request.kind === 'question'
      ? (m.request.questions[0]?.question ?? 'The agent has a question')
      : m.request.title;
  if (m.type === 'event' && m.event.kind === 'result')
    return stripRound(m.event.text).trim().split('\n')[0] || 'Turn ended';
  return null;
}

// With a desktop client active in the last 3 minutes the menu bar notification still shows but the ntfy push is skipped.
export function notifyAway(m: ServerMessage, away: () => LiveChat | null, desktopActive: () => boolean = () => false) {
  const body = detail(m);
  if (body === null) return;
  const chat = away();
  if (!chat) return;
  const kind = m.type === 'pending' ? 'needs' : 'finished';
  const key = m.type === 'pending' ? `needs:${m.request.id}` : kind;
  const prev = last.get(`${chat.id}:${kind}`);
  if (prev && prev.key === key && Date.now() - prev.at < 30_000) return;
  last.set(`${chat.id}:${kind}`, { at: Date.now(), key });
  const title = `${providerLabel(chat.provider)} ${m.type === 'pending' ? 'needs you' : 'finished'} in ${path.basename(chat.cwd)}`;
  post(title, chat.title, body.split(/(?<=[.!?])\s|\n/)[0].slice(0, 200), `${APP}/?chat=${chat.id}`, !desktopActive());
}

export function notifyRunEnded(run: ChatRun, repo: string, push: boolean) {
  const title = `${run.kind === 'tries' ? 'Tries' : run.kind === 'build' ? 'Build' : 'Job'} ended`;
  post(`${title}${repo ? ` in ${repo}` : ''}`, run.title, run.why, `${APP}/?chat=${run.chatId}`, push);
}

// The menu bar app shows the notification and opens url when it is clicked. Without it only the ntfy push goes out.
export function post(title: string, subtitle: string, body: string, url = `${APP}/?view=chats`, push = true) {
  if (push) void pushNtfy(title, subtitle, body, url);
  if (process.platform !== 'darwin') return;
  try {
    const fd = fs.openSync(FIFO, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
    try {
      fs.writeSync(fd, JSON.stringify({ title, subtitle, body, url }) + '\n');
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
}

export const STALL_MS = 10 * 60_000;
export const BUILD_STALL_MS = 8 * 60_000;

// A chat counts as running for the stall watch while its turn runs or a request waits for the user.
export const watched = (s: { session: { running: boolean }; pending: unknown[] }) =>
  s.session.running || s.pending.length > 0;

// Running chats that send nothing for a while are reported once; the mark goes at their next message.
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
    // Returns true when the chat was marked stalled until now.
    seen(id: string, running: boolean) {
      if (running) at.set(id, Date.now());
      else at.delete(id);
      return stalled.delete(id);
    },
    stalled: (id: string) => stalled.has(id),
  };
}

export type OpenTool = { name: string; since: number };

// The alert body for a quiet chat: a pending request first, then an open tool call, else plain silence.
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

// The push body for a quiet chat. A quiet build step is stopped and retried, unless it waits for the user's approval.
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

// Same rule as notifyAway: no alert while someone watches the chat, no ntfy push while the desktop is active.
export function notifyStall(chat: LiveChat, body: string, viewers: number, desktopActive: boolean) {
  if (viewers > 0) return;
  post(
    `${providerLabel(chat.provider)} is quiet in ${path.basename(chat.cwd)}`,
    chat.title,
    body,
    `${APP}/?chat=${chat.id}`,
    !desktopActive,
  );
}

// A topic name on ntfy.sh or a full URL, from the environment or the ntfy key in observe.json. Off without either.
export async function ntfyTopic() {
  if (process.env.AGENTVIEW_NTFY) return process.env.AGENTVIEW_NTFY;
  const cfg = await readJson<any>(OBSERVE, {});
  return typeof cfg?.ntfy === 'string' && cfg.ntfy ? cfg.ntfy : 'off';
}

async function ntfyUrl() {
  const topic = await ntfyTopic();
  if (topic === 'off') return null;
  return /^https?:\/\//.test(topic) ? topic : `https://ntfy.sh/${encodeURIComponent(topic)}`;
}

// HTTP header values must be ASCII; ntfy accepts RFC 2047 for the rest.
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

export async function pushNtfy(title: string, subtitle: string, body: string, url: string, actions = '') {
  const to = await ntfyUrl();
  if (!to) return false;
  return fetch(to, {
    method: 'POST',
    headers: { Title: header(title), ...(url ? { Click: url } : {}), ...(actions ? { Actions: header(actions) } : {}) },
    body: [subtitle, body].filter(Boolean).join('\n'),
    signal: AbortSignal.timeout(10_000),
  })
    .then((r) => r.ok)
    .catch(() => false);
}
