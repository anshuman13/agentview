import { clock, meetingTitle } from '../../../../../shared/util';
import { dayEnd, dayLabel, dayStart } from '../../data/dates';
import type { ItemRow, Profile } from '../../data/sync';
import { atTime } from '../../tasks/data/engine';
import { attends, searchMeetings as rankMeetings } from '../../../../../shared/tasks/meetingSearch';
import { matchHits, parseQuery } from '../../../../../shared/tasks/taskSearch';
import { foldMeetings, type FoldFacts } from '../../../../../shared/tasks/meetingFold';
import { uniqueEvents } from '../../../../../shared/tasks/sameEvent';
import {
  decisionLog,
  factTime,
  linksOf,
  listOf,
  live,
  matcher,
  othersOf,
  queryWords,
  rowMatcher,
  type Decision,
  type Fact,
  type Meeting,
} from '../../wiki/data/wiki';

// Meetings that have started, newest day first and in time order within a day. The future lives in Today and Upcoming.
export function groupMeetings(meetings: Meeting[], now = Date.now()) {
  const day = new Map<Meeting, number>();
  for (const m of live(meetings)) if (m.starts_at != null && m.starts_at <= now) day.set(m, dayStart(m.starts_at));
  const today = dayStart(now);
  const groups: { label: string; rows: Meeting[] }[] = [];
  const sorted = [...day.keys()].sort((a, b) => day.get(b)! - day.get(a)! || a.starts_at! - b.starts_at!);
  let lastDay: number | null = null;
  let label = '';
  for (const m of sorted) {
    const d = day.get(m)!;
    if (d !== lastDay) label = d === today ? 'Today' : dayLabel(m.starts_at!, true);
    lastDay = d;
    const last = groups[groups.length - 1];
    if (last?.label === label) last.rows.push(m);
    else groups.push({ label, rows: [m] });
  }
  return groups;
}

// A meeting's actions are the tasks linked to it: open and done ones are mine, suggested ones wait for me to keep or
// dismiss them, unassigned ones nobody took, and dismissed ones were not mine.
export const actionsOf = (items: ItemRow[], m: { profile: Profile; id: string }) =>
  items.filter((r) => !r.deleted && r.meeting_id === m.id && r.profile === m.profile);

type ActionCount = { total: number; done: number; review: number; unassigned: number; dismissed: number };
const NO_ACTIONS: ActionCount = { total: 0, done: 0, review: 0, unassigned: 0, dismissed: 0 };
const counted = new WeakMap<ItemRow[], Map<string, ActionCount>>();

// Action counts for every meeting, built once per items array.
function actionCounts(items: ItemRow[]) {
  let out = counted.get(items);
  if (!out) {
    out = new Map();
    for (const r of items) {
      if (r.deleted || !r.meeting_id) continue;
      const k = `${r.profile}:${r.meeting_id}`;
      let c = out.get(k);
      if (!c) out.set(k, (c = { ...NO_ACTIONS }));
      if (r.assignee && (r.status === 'open' || r.status === 'done')) continue;
      if (r.status === 'open') c.total++;
      else if (r.status === 'done') {
        c.total++;
        c.done++;
      } else if (r.status === 'suggested') c.review++;
      else if (r.status === 'unassigned') c.unassigned++;
      else if (r.status === 'dismissed') c.dismissed++;
    }
    counted.set(items, out);
  }
  return out;
}

export const actionCount = (items: ItemRow[], m: { profile: Profile; id: string }) =>
  actionCounts(items).get(`${m.profile}:${m.id}`) ?? NO_ACTIONS;

export const pinsOf = (items: ItemRow[], meetings: Meeting[]) => {
  const ids = new Set(meetings.map((m) => m.profile + m.id));
  return items
    .filter((r) => !r.deleted && r.status === 'note' && r.meeting_id && ids.has(r.profile + r.meeting_id))
    .sort((a, b) => b.updated_at - a.updated_at);
};

const attendees = new WeakMap<Meeting, string[]>();

// Cached per meeting row; callers must not mutate the result.
export const peopleOf = (m: Meeting) => {
  let people = attendees.get(m);
  if (!people) {
    const s = typeof m.people === 'string' ? m.people : '';
    people = [...new Set((s.startsWith('[') ? listOf(s) : s.split(',')).map((p) => p.trim()).filter(Boolean))];
    attendees.set(m, people);
  }
  return people;
};

const words = (s: string) => {
  const t = s.trim();
  return (t.includes('@') ? t.slice(0, t.indexOf('@')).replace(/[._+-]+/g, ' ') : t).split(/\s+/).filter(Boolean);
};

// A person's name, or "First Last" derived from an email like first.last@host.
export const displayName = (s: string) =>
  s.includes('@')
    ? words(s)
        .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
        .join(' ') || s.trim()
    : s.trim();

// The same person by name or email, ignoring case.
export const sameName = (a: string, b: string) => words(a).join(' ').toLowerCase() === words(b).join(' ').toLowerCase();
const MAX_PEOPLE = 8;

// The best name for a person: a non-email form some meeting lists for them, else one derived from the email.
export const nameOf = (meetings: Meeting[], person: string) =>
  person.includes('@')
    ? (live(meetings)
        .flatMap(peopleOf)
        .find((p) => !p.includes('@') && sameName(p, person)) ?? displayName(person))
    : person.trim();

// Meetings the person attended, newest first.
export const meetingsOf = (meetings: Meeting[], person: string) =>
  live(meetings)
    .filter((m) => peopleOf(m).some((p) => sameName(p, person)))
    .sort((a, b) => (b.starts_at ?? 0) - (a.starts_at ?? 0));

export const decisionsWith = (log: Decision[], person: string) =>
  person ? log.filter((d) => peopleOf(d.meeting).some((p) => sameName(p, person))) : log;

// What the person took on in meetings, newest meeting first.
export const commitmentsOf = (meetings: Meeting[], person: string) =>
  meetingsOf(meetings, person).flatMap((m) =>
    othersOf(m)
      .filter((o) => sameName(o.who, person))
      .map((o) => ({ meeting: m, what: o.what })),
  );

// The last two earlier meetings in the same profile that share the title or an attendee (meetings of up to 8 people only), newest first, with their decisions and open actions.
export function priorWith(meeting: Meeting, meetings: Meeting[], items: ItemRow[]) {
  const people = peopleOf(meeting);
  const title = meeting.title?.trim().toLowerCase();
  const start = meeting.starts_at;
  if (start == null) return [];
  return live(meetings)
    .filter(
      (m) =>
        m.starts_at != null &&
        m.starts_at < start &&
        m.profile === meeting.profile &&
        m.id !== meeting.id &&
        ((!!title && m.title?.trim().toLowerCase() === title) ||
          (peopleOf(m).length <= MAX_PEOPLE && peopleOf(m).some((p) => people.some((q) => sameName(p, q))))),
    )
    .sort((a, b) => b.starts_at! - a.starts_at!)
    .slice(0, 2)
    .map((m) => ({
      meeting: m,
      decisions: listOf(m.decisions),
      open: actionsOf(items, m).filter((r) => r.status === 'open'),
    }));
}

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const SERIES_NOISE = new RegExp(
  `\\([^)]*\\d[^)]*\\)|\\d{4}-\\d{2}-\\d{2}|\\b${MONTH}\\s*\\d{1,2}\\b|\\b\\d{1,2}\\s*${MONTH}|#\\s*\\d+|\\b\\d+\\b`,
  'g',
);
export const seriesTitle = (t: string | null) =>
  (t ?? '').toLowerCase().replace(SERIES_NOISE, ' ').replace(/\s+/g, ' ').trim();

const seriesTitles = new WeakMap<Meeting, string>();
export const seriesTitleOf = (m: Meeting) => {
  let title = seriesTitles.get(m);
  if (title === undefined) {
    title = seriesTitle(m.title);
    seriesTitles.set(m, title);
  }
  return title;
};

const sharesGuests = (people: string[], other: string[]) => {
  if (!people.length || !other.length) return people.length === other.length;
  return people.filter((p) => other.some((q) => sameName(p, q))).length * 2 >= Math.min(people.length, other.length);
};

// Earlier meetings of the same recurring series: equal title once dates and numbers are stripped, and at least half of the smaller guest list in common. Newest first.
export function seriesOf(meetings: Meeting[], m: Meeting) {
  const title = seriesTitleOf(m);
  const people = peopleOf(m);
  if (!title || m.starts_at == null) return [];
  return live(meetings)
    .filter((x) => {
      if (
        x.profile !== m.profile ||
        x.id === m.id ||
        x.starts_at == null ||
        x.starts_at >= m.starts_at! ||
        seriesTitleOf(x) !== title
      )
        return false;
      return sharesGuests(people, peopleOf(x));
    })
    .sort((a, b) => b.starts_at! - a.starts_at!);
}

const seriesMembers = new WeakMap<Meeting[], Set<string>>();
// Keys (profile + id) of meetings that belong to a series of 2 or more, computed once per meetings array.
export function inSeries(meetings: Meeting[]) {
  let out = seriesMembers.get(meetings);
  if (out) return out;
  out = new Set<string>();
  const buckets = new Map<string, Meeting[]>();
  for (const m of live(meetings)) {
    const title = seriesTitleOf(m);
    if (!title || m.starts_at == null) continue;
    const key = m.profile + '\n' + title;
    buckets.set(key, [...(buckets.get(key) ?? []), m]);
  }
  for (const group of buckets.values()) {
    if (group.length < 2) continue;
    const guests = group.map(peopleOf);
    group.forEach((m, i) => {
      if (group.some((_, j) => j !== i && sharesGuests(guests[i], guests[j]))) out.add(m.profile + m.id);
    });
  }
  seriesMembers.set(meetings, out);
  return out;
}

export const seriesKey = (profile: string, title: string) => profile + '\n' + title;
export const parseSeriesKey = (key: string) => {
  const i = key.indexOf('\n');
  return { profile: key.slice(0, i), title: key.slice(i + 1) };
};

// The meetings of one series page: live, same profile and series title, in a series, started by now. Newest first.
export function seriesMeetings(meetings: Meeting[], profile: string, title: string, now = Date.now()) {
  const inside = inSeries(meetings);
  return live(meetings)
    .filter(
      (m) => m.profile === profile && inside.has(m.profile + m.id) && m.starts_at! <= now && seriesTitleOf(m) === title,
    )
    .sort((a, b) => b.starts_at! - a.starts_at!);
}

// What this meeting repeats from the previous one in its series: decisions made again and questions still being asked.
export function seriesRepeats(m: Meeting, prev: Meeting) {
  const norm = (t: string) => t.trim().toLowerCase();
  const before = new Set(listOf(prev.decisions).map(norm));
  const asked = openQuestions([prev]).map((q) => q.text.toLowerCase());
  return {
    decisions: listOf(m.decisions).filter((t) => t.trim() && before.has(norm(t))),
    questions: openQuestions([m])
      .map((q) => q.text)
      .filter((t) => asked.some((a) => t.toLowerCase().includes(a) || a.includes(t.toLowerCase()))),
  };
}

type MeetingBrief = { tasks: { person: string; items: ItemRow[] }[]; claims: Fact[] };

// Open tasks that mention each attendee and up to three current claims that name an attendee or match the title.
export function briefFor(meeting: Meeting, items: ItemRow[], facts: Fact[]): MeetingBrief {
  const people = peopleOf(meeting);
  const open = items.filter(
    (r) =>
      !r.deleted &&
      r.status === 'open' &&
      r.source !== 'calendar' &&
      !(r.meeting_id === meeting.id && r.profile === meeting.profile),
  );
  const tasks = people
    .map((person) => ({
      person,
      items: open.filter(rowMatcher<ItemRow>([person.toLowerCase()], 'brief-item', (r) => [r.title, r.text, r.people])),
    }))
    .filter((t) => t.items.length > 0);
  const hits = [...people.map((p) => queryWords(p)), queryWords(meeting.title ?? '')].map((words) =>
    rowMatcher<Fact>(words, 'brief', (f) => [f.text]),
  );
  const claims = live(facts)
    .filter((f) => !f.superseded_by && hits.some((hit) => hit(f)))
    .sort((a, b) => factTime(b) - factTime(a))
    .slice(0, 3);
  return { tasks, claims };
}

// A calendar event with no other attendees; the import always stores cal: people as a JSON list.
export const isSolo = (m: Meeting) => m.id.startsWith('cal:') && m.people === '[]';

const CALL_HOSTS = ['meet.google.com', 'zoom.us', 'teams.microsoft.com', 'teams.live.com', 'whereby.com'];

const isCallLink = (url: string) => {
  const host = URL.canParse(url) ? new URL(url).hostname : '';
  return CALL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
};

// A solo calendar event with no call link: a plain page without the meeting sections.
export const isEvent = (m: Meeting) => isSolo(m) && !linksOf(m).some((l) => isCallLink(l.url));

export type MeetingState = 'upcoming' | 'live' | 'waiting' | 'done' | 'missing' | 'manual';

// Where a meeting is between the calendar and its transcript.
export function meetingState(m: Meeting, now = Date.now()): MeetingState {
  if (!m.id.startsWith('cal:')) return 'manual';
  if (m.starts_at != null && m.starts_at > now) return 'upcoming';
  if ((m.ends_at ?? m.starts_at ?? 0) > now) return 'live';
  if (isSolo(m)) return 'manual';
  if (m.transcript === 'missing') return 'missing';
  if (m.transcript === 'done' || (!m.transcript && m.summary)) return 'done';
  return 'waiting';
}

// What an empty My actions or Summary section says, by meeting state.
export function meetingEmpty(state: MeetingState, part: 'actions' | 'summary') {
  if (part === 'summary')
    return state === 'missing'
      ? { title: 'No summary', hint: 'There is no transcript to write it from' }
      : { title: 'No summary yet', hint: 'Written from the transcript after the meeting' };
  if (state === 'missing') return { title: 'No transcript', hint: 'Add actions under More' };
  if (state === 'done') return { title: 'Nothing for you', hint: 'The transcript gave you no actions' };
  return { title: 'No actions yet', hint: 'Your actions from the transcript land here and in Today' };
}

// The row's one state badge: Live while it runs.
export function meetingBadge(m: Meeting, now: number) {
  return m.starts_at! <= now && (m.ends_at ?? m.starts_at!) > now ? 'Live' : null;
}

// Whole minutes left when the meeting starts within the next 10 minutes, else null.
export function joinMinutes(m: Meeting, now: number) {
  const left = m.starts_at! - now;
  return left > 0 && left <= 600000 ? Math.ceil(left / 60000) : null;
}

// The row's meta line: the time, with the day on any other day than today unless noDay. Room and people are on the page.
export function meetingMeta(m: Meeting, now: number, noDay?: boolean) {
  const otherDay = m.starts_at! >= dayEnd(now) || m.starts_at! < dayStart(now);
  return `${!noDay && otherDay ? `${dayLabel(m.starts_at!, true)}, ` : ''}${clock(m.starts_at!)}${m.ends_at ? ` - ${clock(m.ends_at)}` : ''}`;
}

// A recorded meeting: its row shows the dot, and it never folds as routine.
export const hasRecording = (m: Meeting) => !!(m.recorded_ms || m.summary?.trim());

// The fold facts of one listed meeting (shared/tasks/meetingFold.ts).
export function foldFactsOf(m: Meeting, items: ItemRow[], series: Set<string>, now: number): FoldFacts {
  const c = actionCount(items, m);
  return {
    series: series.has(m.profile + m.id),
    notes: !!m.notes?.trim(),
    recorded: hasRecording(m),
    actions: c.total + c.review + c.unassigned > 0,
    live: meetingBadge(m, now) != null,
  };
}

export type Dated = Meeting & { starts_at: number };
export type MeetingDays = { today: Dated[]; week: Dated[]; earlier: Dated[] };

// The default list: today's meetings and the next 7 days in time order, and every day before today newest first.
export function meetingDays(meetings: Meeting[], now = Date.now()): MeetingDays {
  const today = dayStart(now),
    tomorrow = dayEnd(now),
    end = today + 8 * 86400_000;
  const dated = uniqueEvents(
    live(meetings)
      .filter((m): m is Dated => m.starts_at != null)
      .sort((a, b) => a.starts_at - b.starts_at),
  );
  // A meeting still running from before midnight counts for today.
  const before = (m: Dated) => m.starts_at < today && (m.ends_at ?? m.starts_at) <= now;
  const earlier = dated.filter(before);
  return {
    today: dated.filter((m) => !before(m) && m.starts_at < tomorrow),
    week: dated.filter((m) => m.starts_at >= tomorrow && m.starts_at < end),
    earlier: earlier.sort((a, b) => dayStart(b.starts_at) - dayStart(a.starts_at) || a.starts_at - b.starts_at),
  };
}

// One list's meetings folded day by day: each day's routine meetings become one entry.
export function foldByDay(rows: Dated[], facts: (m: Meeting) => FoldFacts) {
  const days: Dated[][] = [];
  for (const m of rows) {
    const last = days.at(-1);
    if (last && dayStart(last[0].starts_at) === dayStart(m.starts_at)) last.push(m);
    else days.push([m]);
  }
  return days.flatMap((d) => foldMeetings(d, facts));
}

const span = (ms: number) => {
  const min = Math.ceil(ms / 60000);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`;
};

// How long until the meeting starts, or until it ends while it runs; null when neither is known.
export function countdown(m: Meeting, now: number) {
  if (m.starts_at! > now) return m.starts_at! - now < 60000 ? 'Starts now' : `Starts in ${span(m.starts_at! - now)}`;
  if (!m.ends_at || m.ends_at <= now) return null;
  return `Ends in ${span(m.ends_at - now)}`;
}

// The shared meeting search (every word in title, people, notes, summary or decisions and every @person in the people,
// ranked), then those only the hub found in the transcript text (said, by profile:id) that have every @person.
export function searchMeetings<M extends Meeting>(
  meetings: M[],
  query: string,
  said?: ReadonlyMap<string, string>,
  now = Date.now(),
) {
  if (!query.trim()) return meetings;
  const { words, people } = parseQuery(query);
  const found = rankMeetings(meetings, words, now, people);
  if (!said?.size) return found;
  const hit = new Set(found);
  return [...found, ...meetings.filter((m) => !hit.has(m) && said.has(`${m.profile}:${m.id}`) && attends(m, people))];
}

// How a Meetings page search row shows: the plain query words marked in its title and transcript text, and the query
// its transcript opens at when the row was found there.
export function meetingRowSearch(m: Meeting, query: string, said?: string) {
  const plain = parseQuery(query).words.join(' ');
  return {
    titleHits: plain ? matchHits(m.title, plain) : [],
    saidHits: plain && said ? matchHits(said, plain) : [],
    openAt: said && plain ? plain : '',
  };
}

export const trackedTopics = (m: Meeting, topics: string[]) =>
  topics.filter((t) =>
    rowMatcher<Meeting>(queryWords(t), 'topic', (r) => [r.title, r.notes, r.summary, r.decisions])(m),
  );

export type Question = { text: string; meeting: Meeting; at: number; profile: Profile };

export const questionKey = (q: Question) => `${q.profile}:${q.text.toLowerCase()}`;

// Unanswered questions from summaries and notes: sentences ending in "?" and bullets under a "Questions" heading. Identical text keeps the newest meeting.
const questionCache = new WeakMap<Meeting[], { from: number; until: number; list: Question[] }>();

// Cached per meetings array until the next meeting starts, since only that changes the answer.
export function openQuestions(meetings: Meeting[], now = Date.now()): Question[] {
  const hit = questionCache.get(meetings);
  if (hit && now >= hit.from && now < hit.until) return hit.list;
  const found = new Map<string, Question>();
  let until = Infinity;
  for (const meeting of live(meetings)) {
    const at = meeting.starts_at ?? meeting.updated_at;
    if (at > now) {
      until = Math.min(until, at);
      continue;
    }
    for (const text of [meeting.summary, meeting.notes]) {
      let under = false;
      for (const raw of (text ?? '').split('\n')) {
        const line = raw.trim();
        const bullet = /^([-*\u2022]|\d+[.)])\s+/.test(line);
        const plain = line
          .replace(/^([-*\u2022]|\d+[.)]|#+)\s+/, '')
          .replace(/\*+/g, '')
          .replace(/\S+:\/\/\S+/g, '')
          .trim();
        if (!line) continue;
        if (!bullet) under = /^(open )?questions:?$/i.test(plain);
        const texts = under && bullet ? [plain] : plain.split(/(?<=[.!?])\s+(?=[A-Z])/).filter((x) => x.endsWith('?'));
        for (const t of texts.map((x) => x.trim()).filter((x) => x.length > 1)) {
          const q = { text: t, meeting, at, profile: meeting.profile };
          const key = questionKey(q);
          if (!found.has(key) || found.get(key)!.at < at) found.set(key, q);
        }
      }
    }
  }
  const list = [...found.values()].sort((a, b) => b.at - a.at);
  questionCache.set(meetings, { from: now, until, list });
  return list;
}

type TopicEntry = { kind: 'meeting' | 'decision' | 'claim'; text: string; at: number; meeting?: Meeting; fact?: Fact };

// Past meetings, decisions and current claims matching the topic, newest first, plus how many are newer than `since`.
export function topicTimeline(
  topic: string,
  meetings: Meeting[],
  facts: Fact[],
  since = 0,
  max = 20,
  now = Date.now(),
) {
  const words = queryWords(topic);
  const hitMeeting = rowMatcher<Meeting>(words, 'topic-line', (m) => [m.title, m.summary]);
  const hit = matcher(words);
  const hitFact = rowMatcher<Fact>(words, 'text', (f) => [f.text]);
  const entries: TopicEntry[] = [
    ...live(meetings)
      .filter(hitMeeting)
      .map((meeting) => ({
        kind: 'meeting' as const,
        text: meetingTitle(meeting),
        at: meeting.starts_at ?? meeting.updated_at,
        meeting,
      })),
    ...decisionLog(meetings)
      .filter((d) => hit(d.text))
      .map((d) => ({ kind: 'decision' as const, text: d.text, at: d.at, meeting: d.meeting })),
    ...live(facts)
      .filter((f) => !f.superseded_by && hitFact(f))
      .map((fact) => ({ kind: 'claim' as const, text: fact.text ?? '', at: factTime(fact), fact })),
  ]
    .filter((e) => e.at <= now)
    .sort((a, b) => b.at - a.at);
  return { entries: entries.slice(0, max), fresh: entries.filter((e) => e.at > since).length };
}

export const MEETING_CHIPS = ['Mine', 'With actions', 'Not recorded', 'Series'] as const;
export type MeetingChip = (typeof MEETING_CHIPS)[number];

// Past meetings that pass every chip that is on; no chips keeps them all.
export function filterMeetings(meetings: Meeting[], items: ItemRow[], chips: MeetingChip[], now = Date.now()) {
  if (!chips.length) return meetings;
  const series = chips.includes('Series') ? inSeries(meetings) : null;
  return meetings.filter((m) => {
    if (chips.includes('Mine') && m.organizer_me !== 1) return false;
    if (chips.includes('With actions')) {
      const c = actionCount(items, m);
      if (!(c.total > c.done || c.review > 0)) return false;
    }
    if (chips.includes('Not recorded') && meetingState(m, now) !== 'missing') return false;
    return !series || series.has(m.profile + m.id);
  });
}

export function stampedNotes(notes: string | null | undefined, text: string, at: number) {
  const t = text.trim();
  if (!t) return null;
  const [first, ...rest] = t.split('\n');
  const line = [`${clock(at)} ${first}`, ...rest].join('\n');
  return notes ? `${notes.trimEnd()}\n${line}` : line;
}

const CADENCES: [number, number, string][] = [
  [0, 2, 'Daily'],
  [5, 9, 'Weekly'],
  [12, 16, 'Every 2 weeks'],
  [26, 35, 'Monthly'],
];

// The usual gap between consecutive occurrences, or null when it is irregular or there is only one.
export function cadenceOf(members: Meeting[]) {
  const times = members.map((m) => m.starts_at!).sort((a, b) => a - b);
  const gaps = times
    .slice(1)
    .map((t, i) => (t - times[i]) / 86400000)
    .sort((a, b) => a - b);
  if (!gaps.length) return null;
  const mid = gaps.length >> 1;
  const days = Math.round(gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2);
  return CADENCES.find(([lo, hi]) => days >= lo && days <= hi)?.[2] ?? null;
}

// The distinct people across the occurrences of a series.
export const seriesPeople = (members: Meeting[]) =>
  members.flatMap(peopleOf).reduce<string[]>((all, p) => (all.some((q) => sameName(p, q)) ? all : [...all, p]), []);

// The soonest upcoming meeting of a series page.
export function nextInSeries(meetings: Meeting[], profile: string, title: string, now = Date.now()) {
  const inside = inSeries(meetings);
  return live(meetings)
    .filter(
      (m) => m.profile === profile && inside.has(m.profile + m.id) && m.starts_at! > now && seriesTitleOf(m) === title,
    )
    .sort((a, b) => a.starts_at! - b.starts_at!)[0];
}

const ACTION_ORDER: Record<string, number> = { open: 0, done: 1 };

// The meeting page's My actions: open ones first, then done ones, each oldest change first.
export const myActions = (all: ItemRow[]) =>
  all
    .filter((r) => r.status === 'open' || r.status === 'done')
    .sort(
      (a, b) =>
        (ACTION_ORDER[a.status ?? ''] ?? 2) - (ACTION_ORDER[b.status ?? ''] ?? 2) || a.updated_at - b.updated_at,
    );

// The meeting page's meta line: weekday and time span; for a meeting also room, people and recorded minutes.
export function pageMeta(m: Meeting, event: boolean) {
  const n = peopleOf(m).length;
  const time = m.starts_at
    ? `${new Date(m.starts_at).toLocaleDateString([], { weekday: 'short' })} ${clock(m.starts_at)}${m.ends_at ? `-${clock(m.ends_at)}` : ''}`
    : '';
  if (event) return time;
  return [
    time,
    m.room,
    n ? (n === 1 ? '1 person' : `${n} people`) : '',
    m.recorded_ms ? `Recorded ${Math.round(m.recorded_ms / 60000)} min` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

// An action row's badge: To review while suggested, Overdue when open past its time, Done when done.
export function actionBadge(row: ItemRow, now = Date.now()) {
  const at = atTime(row.at);
  if (row.status === 'suggested') return { status: 'waiting', label: 'To review' } as const;
  if (row.status === 'open' && at != null && at < now) return { status: 'late', label: 'Overdue' } as const;
  return row.status === 'done' ? ({ status: 'done' } as const) : null;
}

// Who an action can be assigned to: the meeting's people, with the current assignee first when not among them.
export const assignChoices = (cur: string | null, names: string[]) =>
  cur && !names.includes(cur) ? [cur, ...names] : names;

// What a key does on a focused suggested action: move to the next or previous one, accept or dismiss it.
export function reviewKey(key: string): 'next' | 'prev' | 'accept' | 'dismiss' | null {
  if (key === 'j' || key === 'ArrowDown') return 'next';
  if (key === 'k' || key === 'ArrowUp') return 'prev';
  if (key === 'y' || key === 'Enter') return 'accept';
  if (key === 'n' || key === 'Delete' || key === 'Backspace') return 'dismiss';
  return null;
}
