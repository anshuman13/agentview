import type { MessageHit } from './types.js';

export type Commit = { hash: string; subject: string };

const COMMIT = /^\[[^\]\s]+(?: \([^)]*\))? ([0-9a-f]{7,40})\] (.+)$/m;
// The output of a git commit holds the `[branch abc1234] subject` line git prints, or with -q the
// `abc1234 subject` line of a git log --oneline after it.
const ONELINE = /^([0-9a-f]{7,40}) (.+)$/m;

export function commitOf(text: string): Commit | null {
  const m = text.match(COMMIT) ?? text.match(ONELINE);
  return m ? { hash: m[1].slice(0, 7), subject: m[2].trim() } : null;
}

export function snippetAround(text: string, i: number, lead = 40) {
  const from = Math.max(0, i - lead);
  const space = text.indexOf(' ', from);
  const start = from > 0 && space >= 0 && space < i ? space + 1 : from;
  const cut = text.lastIndexOf(' ', start + 160);
  const end = start + 160 >= text.length ? text.length : cut > i ? cut : start + 160;
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

// The newest hits, at most three per chat.
export function newestHits(hits: MessageHit[], max: number) {
  hits.sort((a, b) => b.at.localeCompare(a.at));
  const per = new Map<string, number>();
  return hits
    .filter((h) => {
      const n = (per.get(h.sessionId) ?? 0) + 1;
      per.set(h.sessionId, n);
      return n <= 3;
    })
    .slice(0, max);
}

// The run id a Workflow tool result reports.
export const RUN_ID = /Run ID: (wf_[\w-]+)/;

const LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
const LEAD = /^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm;
// Code marks, bold, struck and italic pairs. A lone * or _ stays: it is a wildcard or part of a name.
const MARKS = /`+|\*\*|__|~~|(?<!\S)[*_](?=\S[^*_]*[*_])|(?<=\S)[*_](?=[\s.,;:!?)]|$)/g;

// A found message without its Markdown marks, on one line.
export const plainLine = (text: string) =>
  text.replace(LINK, '$1').replace(LEAD, '').replace(MARKS, '').replace(/\s+/g, ' ').trim();
