import { readFile } from 'node:fs/promises';
import type { ChatEvent, LiveChat, WorkPage, WorkRow } from '../../../shared/protocol.js';
import { savedChat } from '../agent/allChats.js';
import { binnedIds } from '../agent/claude/sessions/bin.js';
import { strategyOf } from '../agent/registry.js';
import { listSides, listSpawned } from '../agent/spawned.js';
import { clipResult } from '../agent/steps.js';
import { groupOf, listLinks } from '../agent/subChats.js';
import { pageBefore } from '../session/eventLog.js';
import { isTrimmed } from '../session/events.js';
import type { AgentSession } from '../session/session.js';
import { stepPage, workRows, type Now } from '../session/work.js';
import { summaryOf } from './listing.js';
import { bySession } from './state.js';

// All work of a chat: its agents and commands, the side chats and builds it started, and its parts from before a /clear.

const nowOf = ({ state: { session } }: AgentSession): Now => ({
  running: session.running,
  shells: session.shells ?? [],
  canStop: session.capabilities?.stopTask !== false,
});

const readSaved = (id: string) => strategyOf(id).transcripts.read(id);

// A long chat holds only its newest events. The older rows come from its transcript, read once until more are dropped.
const older = new WeakMap<AgentSession, { upTo: string; rows: Promise<WorkRow[]> }>();

const GONE: Now = { running: false, shells: [], canStop: false, gone: true };

async function olderRows(chat: AgentSession): Promise<WorkRow[]> {
  const { events, session } = chat.state;
  if (!session.sessionId || !isTrimmed(events)) return [];
  const upTo = `${session.sessionId}:${events[0].id}`;
  const kept = older.get(chat);
  if (kept?.upTo === upTo) return kept.rows;
  const rows = readSaved(session.sessionId).then(
    (all) => workRows(all ?? [], GONE),
    () => [],
  );
  older.set(chat, { upTo, rows });
  return rows;
}

function chatState(c: LiveChat): WorkRow['state'] {
  if (c.pending > 0 || c.run?.needsYou) return 'needs';
  if (c.running || c.run?.state === 'running') return 'running';
  return c.failed ? 'failed' : 'done';
}

async function childRow(kind: 'side' | 'build', id: string, at: number): Promise<WorkRow | null> {
  const chat = bySession(id);
  if (chat) {
    const live = summaryOf(chat);
    const state = chatState(live);
    const ends = state === 'needs' || state === 'running' ? {} : { endedAt: live.lastActive };
    const stop = kind === 'side' && live.running && { stop: true as const };
    return { id, kind, title: live.title, state, startedAt: at, ...ends, chat: live.id, ...stop };
  }
  const saved = await savedChat(id).catch(() => null);
  return saved && { id, kind, title: saved.title, state: 'done', startedAt: at, endedAt: saved.lastModified };
}

async function childRows(mine: string[]): Promise<WorkRow[]> {
  const [sides, builds, gone] = await Promise.all([listSides(), listSpawned(), binnedIds()]);
  const of = (kind: 'side' | 'build', links: Awaited<ReturnType<typeof listSides>>) =>
    Object.entries(links)
      .filter(([child, l]) => mine.includes(l.parent) && !gone.has(child))
      .map(([child, l]) => childRow(kind, child, l.at));
  return (await Promise.all([...of('side', sides), ...of('build', builds)])).filter((r) => r !== null);
}

// The prompt on one line without the files it names, or the task of a build it starts with.
function promptTitle(prompt: string): string {
  const task = /^Build run, (task \d+ of \d+)\./.exec(prompt.trim());
  if (task) return `T${task[1].slice(1)}`;
  return (
    prompt
      .replace(/(^|\s)@\S+/g, '$1')
      .replace(/\s+/g, ' ')
      .trim() || 'Untitled'
  );
}

async function earlierRow(id: string, at: number | undefined): Promise<WorkRow | null> {
  const saved = await savedChat(id).catch(() => null);
  if (!saved) return null;
  const startedAt = at ?? saved.createdAt ?? saved.lastModified;
  return {
    id,
    kind: 'earlier',
    title: promptTitle(saved.firstPrompt || saved.title),
    state: 'done',
    startedAt,
    endedAt: saved.lastModified,
  };
}

const groupOfChat = async ({ state: { session } }: AgentSession) =>
  session.sessionId ? await groupOf(session.sessionId) : [];

async function earlierRows(chat: AgentSession, mine: string[]): Promise<WorkRow[]> {
  const links = await listLinks();
  const before = mine.filter((id) => id !== chat.state.session.sessionId);
  return (await Promise.all(before.map((id) => earlierRow(id, links[id]?.at)))).filter((r) => r !== null);
}

export async function allWork(chat: AgentSession): Promise<WorkRow[]> {
  const mine = await groupOfChat(chat);
  const own = workRows(chat.state.events, nowOf(chat));
  const [old, children, earlier] = await Promise.all([olderRows(chat), childRows(mine), earlierRows(chat, mine)]);
  const newer = new Set(own.map((r) => r.id));
  return [...old.filter((r) => !newer.has(r.id)), ...own, ...children, ...earlier];
}

const paged = (events: ChatEvent[], before = '') => pageBefore(events, before);

// An agent of an earlier part of the chat, opened from that part's page.
async function earlierStep(chat: AgentSession, id: string) {
  const parts = await groupOfChat(chat);
  for (const part of parts.filter((p) => p !== chat.state.session.sessionId)) {
    const found = stepPage((await readSaved(part)) ?? [], id, GONE);
    if (found) return found;
  }
  return null;
}

async function stepOf(chat: AgentSession, id: string, before?: string): Promise<WorkPage | null> {
  const { events, session } = chat.state;
  const saved = async () => (session.sessionId && (await readSaved(session.sessionId))) || [];
  const found = stepPage(events, id, nowOf(chat)) ?? stepPage(await saved(), id, GONE) ?? (await earlierStep(chat, id));
  if (!found) return null;
  const { file, ...page } = found;
  if (page.events) return { ...page, ...paged(page.events, before) };
  const output = file && (await readFile(file, 'utf8').catch(() => undefined));
  return output ? { ...page, cut: undefined, ...clipResult(output) } : page;
}

export async function workPage(chat: AgentSession, id: string, before?: string): Promise<WorkPage | null> {
  if (!(await groupOfChat(chat)).includes(id)) return stepOf(chat, id, before);
  const [row, events] = await Promise.all([listLinks().then((links) => earlierRow(id, links[id]?.at)), readSaved(id)]);
  return row && events && { row, ...paged(events, before) };
}
