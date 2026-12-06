import type { Database } from 'bun:sqlite';
import { sameAsk, words } from '../../../shared/chat/sameAsk.js';
import { shownTitle } from '../../../shared/util.js';
import { DAY } from '../../../shared/time.js';

export { sameAsk, words };

const CLOSED_DAYS = 30;

// Open, suggested and unassigned items of every source, and ones closed in the last 30 days, so an ask or promise already tracked, done
// or dismissed is not added again from another source. An ask is only matched with asks, and a promise of mine with promises;
// the person must match when both have one.
export function seenItems(db: Database, profile: string, now: number) {
  const seen = db
    .prepare(
      "SELECT id, title, text, people FROM items WHERE profile = ? AND status IN ('suggested', 'open', 'unassigned', 'done', 'dismissed') AND ((deleted = 0 AND status IN ('suggested', 'open', 'unassigned')) OR updated_at > ?)",
    )
    .all(profile, now - CLOSED_DAYS * DAY) as {
    id: string;
    title: string | null;
    text?: string | null;
    people: string | null;
  }[];
  const key = (p: string | null) => (p ?? '').trim().toLowerCase();
  const samePerson = (a: string | null, b: string | null) => !key(a) || !key(b) || key(a) === key(b);
  return {
    known: (id: string, title: string, people: string | null) =>
      seen.some(
        (x) =>
          x.id.startsWith('said:') === id.startsWith('said:') &&
          samePerson(x.people, people) &&
          (x.title?.trim() || x.text?.trim()) &&
          sameAsk(shownTitle(x), title),
      ),
    add: (id: string, title: string, people: string | null) => void seen.push({ id, title, people }),
  };
}
