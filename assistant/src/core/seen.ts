import type { Database } from 'bun:sqlite';
import { DAY } from './time.js';

const STOP = new Set(['the', 'and', 'for', 'you', 'your', 'with', 'about', 'from', 'this', 'that', 'into', 'our', 'are', 'can', 'will', 'not', 'all', 'her', 'his', 'him', 'them', 'they', 'its']);
export const words = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !STOP.has(w)));
// Two titles for the same thing: at least two words in common, and most words of the shorter one are in the other.
export function sameAsk(a: string, b: string) {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return false;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n >= 2 && n / Math.min(x.size, y.size) >= 0.6;
}

const CLOSED_DAYS = 30;

// Open and suggested items of every source, and ones closed in the last 30 days, so an ask or promise already tracked, done
// or dismissed is not added again from another source. An ask is only matched with asks, and a promise of mine with promises;
// the person must match when both have one.
export function seenItems(db: Database, profile: string, now: number) {
  const seen = db.prepare("SELECT id, title, people FROM items WHERE profile = ? AND status IN ('suggested', 'open', 'done', 'dismissed') AND ((deleted = 0 AND status IN ('suggested', 'open')) OR updated_at > ?)").all(profile, now - CLOSED_DAYS * DAY) as { id: string; title: string | null; people: string | null }[];
  const key = (p: string | null) => (p ?? '').trim().toLowerCase();
  const samePerson = (a: string | null, b: string | null) => !key(a) || !key(b) || key(a) === key(b);
  return {
    known: (id: string, title: string, people: string | null) => seen.some((x) => x.id.startsWith('said:') === id.startsWith('said:') && samePerson(x.people, people) && sameAsk(x.title ?? '', title)),
    add: (id: string, title: string, people: string | null) => void seen.push({ id, title, people }),
  };
}
