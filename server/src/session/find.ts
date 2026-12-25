import type { ChatDay, ChatEvent, FindHit } from '../../../shared/protocol.js';
import { ROW_WINDOW } from '../../../shared/protocol.js';
import { plainLine, snippetAround } from '../agent/transcriptText.js';

// How much stands before the word in a hit's line, so that it is not cut off on a phone.
const LEAD = 16;

type Said = Extract<ChatEvent, { kind: 'user' | 'assistant' }>;

// Your prompts and the agent's own replies. What waits to be sent and what a subagent said is left out.
const isSaid = (e: ChatEvent): e is Said =>
  (e.kind === 'user' && !e.queued) || (e.kind === 'assistant' && !e.parent && e.text.trim() !== '');

// The messages with every word of the query, oldest first.
export function findIn(events: ChatEvent[], query: string): FindHit[] {
  if (query.trim().length < 2) return [];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return events.flatMap((e) => {
    if (!isSaid(e)) return [];
    const low = e.text.toLowerCase();
    if (!words.every((w) => low.includes(w))) return [];
    const line = plainLine(e.text);
    const at = Math.max(0, line.toLowerCase().indexOf(words[0]));
    return [{ id: e.id, who: e.kind, text: snippetAround(line, at, LEAD), at: e.at }];
  });
}

function dayIn(zone?: string) {
  const parts = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  try {
    return new Intl.DateTimeFormat('en-CA', { ...parts, timeZone: zone || undefined });
  } catch {
    return new Intl.DateTimeFormat('en-CA', parts);
  }
}

// The first message of each day in the reader's time zone, newest day first.
export function daysOf(events: ChatEvent[], zone?: string): ChatDay[] {
  const day = dayIn(zone);
  const days: ChatDay[] = [];
  let last = '';
  for (const e of events) {
    if (!isSaid(e) || !e.at) continue;
    const on = day.format(e.at);
    if (on > last) {
      days.push({ id: e.id, at: e.at });
      last = on;
    }
  }
  return days.reverse();
}

const held = (events: ChatEvent[], id: string) => {
  const at = events.findIndex((e) => e.id === id);
  if (at < 0) throw new Error('That message is no longer held');
  return at;
};

const page = (events: ChatEvent[], from: number, to: number) => ({
  events: events.slice(from, to),
  earlier: from,
  later: Math.max(0, events.length - to),
});

// The message with what stands around it.
export function pageAround(events: ChatEvent[], id: string) {
  const from = Math.max(0, held(events, id) - Math.floor(ROW_WINDOW / 2));
  return page(events, from, from + ROW_WINDOW);
}

export function pageAfter(events: ChatEvent[], id: string) {
  const from = held(events, id) + 1;
  return page(events, from, from + ROW_WINDOW);
}
