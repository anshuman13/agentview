import path from 'node:path';
import type { ChatEvent } from '../../../shared/protocol.js';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import { withoutKeys } from '../../../shared/util.js';
import { STATE_DIR } from '../config.js';
import { log } from '../log.js';

// The end of a turn you stopped. No agent's transcript says that it was you, so Mekk keeps it, by session.
export type Stop = { id: string; at: number };

const KEEP = 200;
const FILE = path.join(STATE_DIR, 'chat-stops.json');
const read = () => readJsonSync<Record<string, Stop[]>>(FILE, {});

function write(all: Record<string, Stop[]>) {
  try {
    writeJsonSync(FILE, all);
  } catch (err) {
    log('chat', 'could not save that you stopped a reply', err);
  }
}

export const stopsOf = (session: string | null) => (session && read()[session]) || [];

export function saveStop(session: string | null, stop: Stop) {
  if (!session) return;
  const all = read();
  write({ ...all, [session]: [...(all[session] ?? []), stop].slice(-KEEP) });
}

export function forgetStops(sessions: string[]) {
  const all = read();
  if (sessions.some((s) => s in all)) write(withoutKeys(all, sessions));
}

// What the chat itself did, in the order of time. An agent's steps stand with its call, whenever they ran.
const ownStep = (e: ChatEvent) =>
  e.kind === 'user' || ((e.kind === 'assistant' || e.kind === 'tool_use') && e.parent === undefined);

// Claude Code's own note of a stop.
const isNote = (e: ChatEvent) => e.kind === 'system' && e.text === 'Interrupted';

function withStop(events: ChatEvent[], { id, at }: Stop): ChatEvent[] {
  const stopped = (e: ChatEvent) => (e.kind === 'result' ? { ...e, text: '', isError: false, stopped: true } : e);
  if (events.some((e) => e.id === id)) return events.map((e) => (e.id === id ? stopped(e) : e));
  // A transcript that names its turns otherwise: the stop came after the last thing the chat did before it.
  const last = events.reduce((found, e, i) => (ownStep(e) && e.at <= at ? i : found), -1);
  if (last < 0) return events;
  const next = events.findIndex((e, i) => i > last && ownStep(e));
  const end = next < 0 ? events.length : next;
  const tail = events.slice(last + 1, end).filter((e) => !isNote(e));
  const marked = tail.some((e) => e.kind === 'result')
    ? tail.map(stopped)
    : [...tail, { id, kind: 'result' as const, text: '', isError: false, at, stopped: true }];
  return [...events.slice(0, last + 1), ...marked, ...events.slice(end)];
}

// A loaded history with the replies you stopped marked again.
export const withStops = (events: ChatEvent[], stops: Stop[]) => stops.reduce(withStop, events);
