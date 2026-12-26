import type { Database } from 'bun:sqlite';
import { type Profile, stmt, textList } from '../core/db.js';
import { applyChanges, type Change } from '../core/sync.js';
import { DAY, dayStart, HOUR } from '../../../shared/time.js';
import { readJson } from '../thread/card.js';

// When Mordin brings a thing up, kept as JSON in the item's focus. Without one the apps show it an hour after it came in.
export type Focus = {
  at: number;
  // One sentence on why it matters then.
  why: string | null;
  // What the person asks, as one short question.
  ask: string | null;
  // When the person needs the answer.
  by: number | null;
  // The rule of mine it follows (tell.ts).
  told: string | null;
  judged: number;
};

// Requests that get one reply, kept as JSON in the same_ask of each. more: this one asks for something else too, so it
// is answered on its own. An ask I left out has alone, and is never put together with others again.
export type Same = { key: string; name: string; ask: string; reply: string; more: 0 | 1; alone?: 1 };

// A date the apps can show and that never comes.
export const NEVER = Date.UTC(2100, 0, 1);
const MEETING_SOON = 2 * HOUR;

export type Item = {
  id: string;
  profile: Profile;
  title: string | null;
  text: string | null;
  source: string | null;
  people: string | null;
  at: number | null;
  status: string;
  draft: string | null;
  meeting_id: string | null;
  snoozed_until: number | null;
  field_times: string;
  focus: string | null;
  same_ask: string | null;
};

export const focusOf = (r: { focus: string | null }) => {
  const f = readJson<Focus>(r.focus);
  return typeof f?.at === 'number' ? (f as Focus) : null;
};
export const sameOf = (r: { same_ask: string | null }) => readJson<Same>(r.same_ask) as Same | null;

export const isAsk = (r: Pick<Item, 'id' | 'source'>) =>
  !r.id.startsWith('said:') && (r.source === 'slack' || r.source === 'gmail');
export const personOf = (r: Pick<Item, 'people'>) => (r.people ?? '').split(' · ')[0].trim();

// What Mordin gives a time to come up: every open thing but those that always show, which are the tasks of a meeting.
export const openItems = (db: Database, profile: Profile) =>
  (
    stmt(
      db,
      "SELECT id, profile, title, text, source, people, at, status, draft, meeting_id, snoozed_until, field_times, focus, same_ask FROM items WHERE profile = ? AND deleted = 0 AND status IN ('open', 'suggested') AND COALESCE(source, '') NOT IN ('calendar', 'points') ORDER BY updated_at DESC, id",
    ).all(profile) as Item[]
  ).filter((r) => !r.meeting_id);

export const focusChange = (r: Pick<Item, 'id' | 'profile'>, focus: Focus | null, now: number): Change => ({
  table: 'items',
  id: r.id,
  profile: r.profile,
  updated_at: now,
  fields: { focus: focus && JSON.stringify(focus) },
});

const timeOf = (r: Item, field: string) => Number((JSON.parse(r.field_times || '{}') as Record<string, number>)[field]);

// Whoever is in a meeting of mine that starts soon.
function meetingSoon(db: Database, profile: Profile, now: number) {
  const rows = stmt(
    db,
    'SELECT people FROM meetings WHERE profile = ? AND deleted = 0 AND starts_at > ? AND starts_at <= ?',
  ).all(profile, now, now + MEETING_SOON) as { people: string | null }[];
  return new Set(rows.flatMap((m) => textList(m.people)).map((p) => p.trim().toLowerCase()));
}

// Why a thing that is held must come up now, whatever the model said. Null when it can wait.
export function mustCome(r: Item, f: Pick<Focus, 'by' | 'judged'>, near: Set<string>, now: number): string | null {
  const today = dayStart(now + DAY);
  if (r.at && r.at < today) return 'due';
  if (f.by && f.by < today) return 'deadline';
  if (isAsk(r) && timeOf(r, 'text') > f.judged) return 'asked again';
  return near.has(personOf(r).toLowerCase()) ? 'meeting' : null;
}

// Without the model: what is held comes up once it is due, needed today, asked for again or its person meets me soon.
// What I told Mordin myself goes before all of that.
export function bringUp(db: Database, profile: Profile, now: number) {
  const near = meetingSoon(db, profile, now);
  const changes = openItems(db, profile).flatMap((r) => {
    const f = focusOf(r);
    return f && f.at > now && !f.told && mustCome(r, f, near, now) ? [focusChange(r, { ...f, at: now }, now)] : [];
  });
  applyChanges(db, changes);
  return changes.length;
}

// When a held thing comes up; null once it is up. What I put off myself waits for that time.
export function comesUp(r: Pick<Item, 'focus' | 'snoozed_until'>, now: number): number | null {
  const at = Math.max(focusOf(r)?.at ?? 0, Number(r.snoozed_until ?? 0));
  return at > now ? at : null;
}

export const heldNow = (db: Database, id: string, now: number) => {
  const r = stmt(db, 'SELECT focus, NULL AS snoozed_until FROM items WHERE id = ? AND deleted = 0').get(id) as Pick<
    Item,
    'focus' | 'snoozed_until'
  > | null;
  return r ? comesUp(r, now) : null;
};
