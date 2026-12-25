import { STEP_FROM } from '../../../shared/build/build.js';
import type { PendingRequest, ServerMessage } from '../../../shared/protocol.js';
import { errText } from '../../../shared/util.js';
import { log } from '../log.js';
import { notifyBuildNeeds } from '../integrations/notify.js';
import { desktopActive } from '../presence.js';
import type { EngineBuild } from '../session/build/engine/runner.js';
import type { Build, Command } from '../session/build/engine/types.js';
import { isOver, linesOf, runOf } from '../session/build/engine/view.js';
import type { AgentSession } from '../session/session.js';
import { runs, summaryOf } from './listing.js';
import { night } from './night/night.js';
import { noteEnd } from './seen.js';
import { bySession, hub, live, viewers } from './state.js';

// What a build on the engine shows in the chat it belongs to. Its run record says which chat that is.

export const chatNow = (id: string) => runs.get(id)?.chatId;
const openChat = (id: string) => live.get(chatNow(id) ?? '')?.chat;
export const firstSessionOf = (id: string) => openChat(id)?.firstSession ?? undefined;

// The record today's apps, the needs list and the live list read.
export const showBuild = (
  b: EngineBuild,
  owner = { chatId: (b.chat && bySession(b.chat)?.id) || '', sessionId: b.chat },
) => runs.show(runOf(b), owner);

// One line per finished part, question and end, without a turn of the agent.
export function tellChat(b: EngineBuild, before: Build) {
  const chat = openChat(b.id);
  const old = new Set(linesOf({ ...b, build: before }).map((l) => l.id));
  if (chat) for (const line of linesOf(b)) if (!old.has(line.id)) chat.pushEvent(line);
  const ended = isOver(b) && before.status !== 'done' && before.status !== 'stopped';
  const sessionId = chat?.state.session.sessionId ?? b.chat;
  if (ended && sessionId && !(chat && viewers(chat)))
    void noteEnd(sessionId, false).catch((err) => log('seen', 'could not mark the end of a build', err));
}

export function askYou(b: EngineBuild, { task, needs }: Extract<Command, { kind: 'needs_you' }>) {
  const chat = openChat(b.id);
  const run = runs.get(b.id);
  if (!run || night.hold(run) || desktopActive(hub.desktopAt) || (chat && viewers(chat))) return;
  const { ask } = b.build;
  const check = ask && ask.task === task ? { check: true as const, ...(ask.line && { line: ask.line }) } : {};
  notifyBuildNeeds(run, { task, ...needs, ...check }, chat && summaryOf(chat));
}

// The question stays the same, so the task that asks is named under it.
function named(req: PendingRequest, task: number): PendingRequest {
  if (req.kind !== 'permission') return req;
  const who = task > STEP_FROM ? 'End of the build' : `Task ${task}`;
  return { ...req, detail: req.detail ? `${who}: ${req.detail}` : who };
}

export function shareRequests(chat: AgentSession, s: AgentSession, task: number) {
  for (const req of s.state.pending) chat.approvals.share(named(req, task), s.approvals);
}

// A permission a task's agent asks for shows in the chat, which opens for it, and is answered there.
export function shareRequest(id: string, task: number, s: AgentSession, m: ServerMessage) {
  if (m.type === 'resolved') return openChat(id)?.approvals.unshare(m.id);
  if (m.type !== 'pending') return;
  const chat = openChat(id);
  if (chat) return shareRequests(chat, s, task);
  // The chat takes over what waits once it is open.
  const sessionId = runs.get(id)?.sessionId;
  if (sessionId)
    hub.openSaved(sessionId).catch((err) => log('build', `could not open the chat of build ${id}: ${errText(err)}`));
}
