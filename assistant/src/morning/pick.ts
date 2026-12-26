import type { Database } from 'bun:sqlite';
import type { MorningChats } from '../../../shared/hub/types.js';
import { type Span, taskMin, workGaps } from '../../../shared/tasks/plan.js';
import { DAY, dayStart, MIN } from '../../../shared/time.js';
import { clock, isBlock, shownTitle, ymd } from '../../../shared/util.js';
import type { Profile } from '../core/db.js';
import { comesUp, focusOf, isAsk, type Item, personOf, sameOf } from '../focus/rules.js';
import { readJson } from '../thread/card.js';
import { briefId, nightFrom, nightTo } from './told.js';

// The brief: at most this many things, whatever is open.
const MOST = 3;
const LONG = 20 * 60 * MIN;
const HALF = 30 * MIN;

// One thing of the brief, a line of the row's `rows`. section, meta, item and meeting are what an older app reads.
export type BriefEntry = {
  section: 'asks' | 'tasks' | 'chats' | 'left';
  title: string;
  meta: string;
  item: string;
  meeting: string;
  // The card it is on Home and in the thread: "task:<profile>:<id>", "same:<key>", "chats" or "after:<profile>:<id>".
  key: string;
  // Its place in the brief, over work and personal.
  n: number;
  // Why it matters today.
  why: string;
  // What makes it new, so it is not there again the day after without another reason.
  reason: string;
  // The free time a task fits in.
  slot?: Span;
  chats?: string[];
};
// lead is how the notification starts with it, next how it goes on with it.
export type Pick = BriefEntry & { profile: Profile; lead: string; next: string };
type Found = Omit<Pick, 'n' | 'meta'>;

type Thing = Item & { assignee: string | null; rolled_from: number | null };

const lower = (s: string) => (/^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const end = (s: string) => (/[.?!…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const hour = (t: number) => (clock(t) === '12:00' ? 'noon' : clock(t));
const first = (r: Thing) => (r.source === 'slack' ? personOf(r).split(' ')[0] : personOf(r)) || 'Somebody';
export const names = (list: string[]) => {
  if (list.length < 2) return list.join('');
  return list.length > 3
    ? `${list.slice(0, 2).join(', ')} and others`
    : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
};

// "yesterday" or "on Monday".
function dayWord(t: number, now: number) {
  const days = Math.round((dayStart(now) - dayStart(t)) / DAY);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `on ${new Date(t).toLocaleDateString('en-GB', { weekday: 'long' })}`;
  return `on ${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`;
}

const things = (db: Database, profile: Profile) =>
  db
    .prepare(
      "SELECT id, profile, title, text, source, people, at, status, draft, meeting_id, snoozed_until, field_times, focus, same_ask, assignee, rolled_from FROM items WHERE profile = ? AND deleted = 0 AND status IN ('open', 'suggested') AND COALESCE(source, '') NOT IN ('calendar', 'points') AND COALESCE(assignee, '') = '' ORDER BY id",
    )
    .all(profile) as Thing[];

const timeOf = (r: Thing, field: string) => readJson<Record<string, number>>(r.field_times)?.[field] ?? 0;

const blank = { item: '', meeting: '' };

function askFound(r: Thing, now: number): Found {
  const f = focusOf(r);
  const by = f?.by && f.by > now && f.by < dayStart(now + DAY) ? f.by : null;
  const who = first(r);
  const asked = timeOf(r, 'text');
  const needs = `${who} needs an answer by ${by && hour(by)}`;
  return {
    ...blank,
    section: 'asks',
    title: shownTitle(r).replace(/^(reply|respond) to /i, 'Answer '),
    item: r.id,
    key: `task:${r.profile}:${r.id}`,
    why: end(f?.why ?? (by ? needs : `${who} asked ${dayWord(asked || now, now)}`)),
    reason: by ? `by:${by}` : `asked:${asked}`,
    profile: r.profile,
    lead: by ? needs : `${who} waits for your answer`,
    next: `an answer to ${who}`,
  };
}

// People who ask the same are one thing.
function sameFound(rows: Thing[], now: number): Found | null {
  const who = [...new Set(rows.map(first))];
  const same = sameOf(rows[0]);
  if (who.length < 2 || !same) return null;
  const all = rows.map((r) => askFound(r, now));
  const needed = all.find((f) => f.reason.startsWith('by:'));
  return {
    ...(needed ?? all[0]),
    title: `Answer ${names(who)}: ${same.name}`,
    key: `same:${same.key}`,
    why: end(rows.map((r) => focusOf(r)?.why).find(Boolean) ?? 'They ask the same'),
    lead: needed?.lead ?? `${names(who)} wait for your answer`,
    next: `an answer to ${names(who)}`,
  };
}

function asksOf(all: Thing[], now: number): Found[] {
  const asks = all.filter((r) => isAsk(r) && !r.at && personOf(r) && !comesUp(r, now));
  const by = (r: Thing) => focusOf(r)?.by ?? Infinity;
  asks.sort((a, b) => by(a) - by(b) || timeOf(b, 'text') - timeOf(a, 'text'));
  const groups = new Set<string>();
  return asks.flatMap((r) => {
    const same = sameOf(r);
    if (!same?.key || same.more) return [askFound(r, now)];
    if (groups.has(same.key)) return [];
    const group = sameFound(
      asks.filter((x) => sameOf(x)?.key === same.key && !sameOf(x)?.more),
      now,
    );
    if (!group) return [askFound(r, now)];
    groups.add(same.key);
    return [group];
  });
}

// A task at 00:00 or 09:00 has only its day. A 09:00 that somebody typed is saved a second later.
const hasTime = (at: number) => !['00:00', '09:00'].includes(clock(at)) || at % MIN === 1000;

// Free time in the working day after the morning has begun, each part given to one task only.
class Free {
  private busy: Span[];
  constructor(
    db: Database,
    private now: number,
  ) {
    const rows = db
      .prepare('SELECT id, starts_at, ends_at FROM meetings WHERE deleted = 0 AND starts_at < ? AND ends_at > ?')
      .all(dayStart(now + DAY), now) as { id: string; starts_at: number; ends_at: number }[];
    this.busy = rows.filter((m) => m.ends_at - m.starts_at < LONG).map((m) => [m.starts_at, m.ends_at]);
  }

  take(title: string): Span | undefined {
    if ([0, 6].includes(new Date(this.now).getDay())) return undefined;
    const need = taskMin(title) * MIN;
    const from = Math.ceil((this.now + HALF) / HALF) * HALF;
    const gap = workGaps(this.busy, from).find(([a, b]) => b - a >= need);
    if (!gap) return undefined;
    const slot: Span = [gap[0], gap[0] + need];
    this.busy.push(slot);
    return slot;
  }
}

function taskFound(r: Thing, free: Free, now: number): Found {
  const at = Number(r.at);
  const due = r.rolled_from ?? at;
  const late = due < dayStart(now);
  const title = shownTitle(r);
  const slot = late || !hasTime(at) ? free.take(title) : undefined;
  const when = late ? `It was due ${dayWord(due, now)}` : `It is due ${hasTime(at) ? `at ${hour(at)}` : 'today'}`;
  return {
    ...blank,
    section: 'tasks',
    title,
    item: r.id,
    key: `task:${r.profile}:${r.id}`,
    why: end(focusOf(r)?.why ?? `${when}${slot ? `, and you are free from ${hour(slot[0])}` : ''}`),
    reason: late ? 'late' : `due:${ymd(at)}`,
    ...(slot && { slot }),
    profile: r.profile,
    lead: late ? `${title} is late` : `${title} is due today`,
    next: lower(title),
  };
}

// Open tasks due today or late. What I told Mordin to bring up later stays away.
const dueTasks = (all: Thing[], now: number) =>
  all
    .filter((r) => {
      if (r.status !== 'open' || !r.at || Number(r.at) >= dayStart(now + DAY)) return false;
      const f = focusOf(r);
      return Number(r.snoozed_until ?? 0) <= now && !(f?.told && f.at > now);
    })
    .sort((a, b) => Number(a.rolled_from ?? a.at) - Number(b.rolled_from ?? b.at));

const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

function chatsFound({ chats }: MorningChats, profile: Profile, seen: Set<string>): Found[] {
  const reason = (c: MorningChats['chats'][number]) => `${c.id}:${c.ask}`;
  const fresh = chats.filter((c) => !seen.has(reason(c)));
  if (!fresh.length) return [];
  const titles = names(fresh.map((c) => c.title));
  const many = `${COUNT[fresh.length] ?? fresh.length} chats`;
  const stopped = fresh.every((c) => c.question)
    ? 'stopped at a question'
    : fresh[1]
      ? 'wait for you'
      : 'waits for you';
  const title = `${fresh[1] ? many : titles} ${stopped}`;
  return [
    {
      ...blank,
      section: 'chats',
      title,
      key: 'chats',
      why: `${fresh[1] ? titles : 'It'} can't go on without you.`,
      reason: fresh.map(reason).join(' '),
      chats: fresh.map((c) => c.id),
      profile,
      lead: title,
      next: fresh[1] ? `${lower(many)} that wait` : `${titles}, which waits`,
    },
  ];
}

// The meetings whose summary came in the night with actions for me.
export const summedUp = (db: Database, profile: Profile, now: number) =>
  db
    .prepare(
      "SELECT m.id, m.profile, m.title, m.ends_at FROM meetings m WHERE m.deleted = 0 AND m.profile = ? AND m.transcript = 'done' AND m.ends_at > ? AND CAST(json_extract(m.field_times, '$.transcript') AS INTEGER) > ? AND CAST(json_extract(m.field_times, '$.transcript') AS INTEGER) <= ? AND EXISTS (SELECT 1 FROM items i WHERE i.deleted = 0 AND i.profile = m.profile AND i.meeting_id = m.id AND i.status IN ('open', 'suggested')) ORDER BY m.ends_at",
    )
    .all(profile, now - DAY, nightFrom(now), nightTo(now)) as {
    id: string;
    profile: Profile;
    title: string | null;
    ends_at: number;
  }[];

const meetingsFound = (db: Database, profile: Profile, now: number): Found[] =>
  summedUp(db, profile, now)
    .filter((m) => !isBlock(m.id))
    .map((m) => {
      const title = m.title ?? 'a meeting';
      return {
        ...blank,
        section: 'left',
        title: `See what came out of ${title}`,
        meeting: m.id,
        key: `after:${profile}:${m.id}`,
        why: `It ended ${dayWord(m.ends_at, now)}, and it left something for you to do.`,
        reason: 'ended',
        profile,
        lead: `${title} left something for you to do`,
        next: `what came out of ${title}`,
      };
    });

export const entriesOf = (rows: string | null) => {
  try {
    const list = JSON.parse(rows ?? '[]');
    return Array.isArray(list) ? (list as BriefEntry[]).filter((e) => typeof e?.key === 'string') : [];
  } catch {
    return [];
  }
};

// What the brief before this one had of a profile: Friday's on a Monday for work.
function before(db: Database, profile: Profile, now: number) {
  const row = db
    .prepare(
      "SELECT rows FROM briefs WHERE deleted = 0 AND profile = ? AND kind = 'morning' AND id < ? AND to_at > ? ORDER BY id DESC LIMIT 1",
    )
    .get(profile, briefId(now), now - 4 * DAY) as { rows: string | null } | null;
  return entriesOf(row?.rows ?? null);
}

// Who needs an answer today goes first. Then each kind has its first one before any has its second.
function choose(asks: Found[], tasks: Found[], chats: Found[], meetings: Found[]) {
  const urgent = asks.filter((a) => a.reason.startsWith('by:'));
  const others = asks.filter((a) => !urgent.includes(a));
  const line = [
    ...urgent,
    ...(urgent.length ? [] : others.slice(0, 1)),
    ...tasks.slice(0, 1),
    ...chats,
    ...meetings.slice(0, 1),
    ...others,
    ...tasks,
    ...meetings,
  ];
  const chosen = new Set([...new Set(line)].slice(0, MOST));
  return [...urgent, ...others, ...tasks, ...chats, ...meetings].filter((f) => chosen.has(f));
}

export function pick(db: Database, profiles: Profile[], waits: MorningChats, now: number): Pick[] {
  const old = profiles.map((p) => before(db, p, now));
  const seen = new Set(old.flat().map((e) => `${e.key} ${e.reason}`));
  const fresh = (f: Found) => !seen.has(`${f.key} ${f.reason}`);
  const seenChats = new Set(
    old.flat().flatMap((e) => (e.key === 'chats' && typeof e.reason === 'string' ? e.reason.split(' ') : [])),
  );
  const free = new Free(db, now);
  const all = profiles.flatMap((p) => things(db, p));
  // Only a task that is chosen takes its time.
  const tasks = dueTasks(all, now).filter((r) => {
    const late = Number(r.rolled_from ?? r.at) < dayStart(now);
    return !seen.has(`task:${r.profile}:${r.id} ${late ? 'late' : `due:${ymd(Number(r.at))}`}`);
  });
  const found = choose(
    asksOf(all, now).filter(fresh),
    tasks.slice(0, MOST).map((r) => taskFound(r, free, now)),
    chatsFound(waits, profiles[0], seenChats),
    profiles.flatMap((p) => meetingsFound(db, p, now)).filter(fresh),
  );
  return found.map((f, n) => ({ ...f, meta: f.why, n }));
}
