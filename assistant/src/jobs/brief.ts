import type { Database } from 'bun:sqlite';
import { pushNtfy } from '../../../server/src/integrations/notify.js';
import { atRisk, minutesText, workGaps, type Span } from '../../../shared/build/plan.js';
import { blockId, clock, isBlock, shownTitle, ymd } from '../../../shared/util.js';
import { isLate, waitingOn } from '../../../shared/chat/waiting.js';
import { deleteMeta, getMeta, pruneMeta, setMeta, type Profile } from '../core/db.js';
import { loop } from '../core/once.js';
import { applyChanges } from '../core/sync.js';
import { DAY, HOUR, addWorkdays, inWeekHours, localDate } from '../core/time.js';
import { run } from '../slack/slack.js';
import { scanPaused } from '../core/claude.js';
import { ACCOUNT_OF } from '../calendar/calendar.js';
import { sameEvent, uniqueEvents } from '../../../shared/tasks/sameEvent.js';
import { closedByCodex, isAutoDone, wasUnassigned } from '../../../shared/build/autoDone.js';
import { doneCheckTries, rejectedOf } from './doneCheck.js';

const PROFILES: Profile[] = ['work', 'personal'];
const TOP = 5;
const ROWS = 20;
const LONG = 20 * 3600_000;
const KEEP = 60 * DAY;

type Row = { title: string | null; text?: string | null };
type BriefRow = { section: string; title: string; meta: string; item: string; meeting: string };
export type Brief = { title: string; text: string; rows: BriefRow[]; empty: boolean };

export const briefId = (now: number) => `morning:${ymd(now)}`;
const dated = (t: { at: number | null }) => t.at != null && (t.at as unknown) !== '';
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const age = (ms: number) => (ms < DAY ? 'today' : plural(Math.floor(ms / DAY), 'day'));
const section = (name: string, rows: Partial<BriefRow>[]) =>
  rows.slice(0, ROWS).map((r) => ({ title: '', meta: '', item: '', meeting: '', ...r, section: name }));
const top = <T extends Row>(rows: T[], tag: (r: T) => string = () => '') => [
  ...rows.slice(0, TOP).map((r) => `- ${shownTitle(r)}${tag(r)}`),
  ...(rows.length > TOP ? [`- +${rows.length - TOP} more`] : []),
];

// Open tasks due this week that will not fit in the free work time before they are due; tasks with a focus block ahead are covered.
function riskCount(db: Database, profile: Profile, now: number) {
  const week = new Date(now).setHours(24 * 7, 0, 0, 0);
  const busy = db
    .prepare(
      'SELECT starts_at, ends_at FROM meetings WHERE deleted = 0 AND profile = ? AND starts_at < ? AND ends_at > ? AND ends_at - starts_at < ?',
    )
    .all(profile, week, now, LONG) as { starts_at: number; ends_at: number }[];
  const tasks = db
    .prepare(
      "SELECT i.title, i.text, CAST(i.at AS INTEGER) AS due FROM items i WHERE i.deleted = 0 AND i.profile = ? AND i.status = 'open' AND COALESCE(i.source, '') NOT IN ('calendar', 'meeting') AND i.at IS NOT NULL AND i.at <> '' AND CAST(i.at AS INTEGER) < ? AND NOT EXISTS (SELECT 1 FROM meetings m WHERE m.profile = i.profile AND m.id = ? || i.id AND m.deleted = 0 AND m.ends_at > ?)",
    )
    .all(profile, week, blockId(''), now) as { title: string | null; text: string | null; due: number }[];
  return atRisk(
    tasks.map((t) => ({ ...t, title: shownTitle(t) })),
    busy.map((m) => [m.starts_at, m.ends_at] as Span),
    now,
  ).length;
}

// Open items that wait on a person, and sent mail with no reply, that have waited over 3 workdays.
function latePromises(db: Database, profile: Profile, now: number) {
  const rows = db
    .prepare(
      "SELECT title, text, people, updated_at, field_times FROM items WHERE deleted = 0 AND profile = ? AND status = 'open' AND COALESCE(source, '') <> 'calendar'",
    )
    .all(profile) as {
    title: string | null;
    text: string | null;
    people: string | null;
    updated_at: number;
    field_times: string;
  }[];
  const created = (r: (typeof rows)[number]) =>
    Math.min(r.updated_at, ...Object.values(JSON.parse(r.field_times) as Record<string, number>).filter((t) => t > 0));
  const items = rows.filter((r) => waitingOn(r) && isLate(created(r), now)).length;
  const mail = (
    db.prepare("SELECT text FROM briefs WHERE deleted = 0 AND profile = ? AND kind = 'waiting'").all(profile) as {
      text: string | null;
    }[]
  ).flatMap((b) => {
    try {
      const list = JSON.parse(b.text || '[]');
      return Array.isArray(list) ? (list as { to?: string; subject?: string; sent_at: number }[]) : [];
    } catch {
      return [];
    }
  });
  return items + mail.filter((w) => w.to && w.subject && isLate(w.sent_at, now)).length;
}

const lastBrief = (db: Database, profile: Profile, now: number) =>
  (
    db
      .prepare(
        "SELECT MAX(to_at) AS t FROM briefs WHERE deleted = 0 AND profile = ? AND kind = 'morning' AND id <> ? AND to_at < ?",
      )
      .get(profile, briefId(now), now) as { t: number | null }
  ).t ?? now - DAY;

// Tasks the done check called done since the last morning brief without a link the evidence rule accepts, still open,
// suggested or unassigned and still tagged maybe-done (Not done drops the tag), with that link and reason.
function maybeDone(db: Database, profile: Profile, now: number) {
  const since = lastBrief(db, profile, now);
  const open = db.prepare(
    "SELECT title, text FROM items WHERE deleted = 0 AND profile = ? AND id = ? AND status IN ('open', 'suggested', 'unassigned') AND (' ' || COALESCE(tags, '') || ' ') LIKE '% maybe-done %'",
  );
  return Object.entries(rejectedOf(db, profile))
    .filter(([, r]) => r.at >= since && r.at <= now)
    .sort(([, a], [, b]) => a.at - b.at)
    .flatMap(([id, r]) => {
      const row = open.get(profile, id) as Row | null;
      return row ? [{ id, title: shownTitle(row), meta: [r.reason, r.url].filter(Boolean).join(' · ') }] : [];
    });
}

// Tasks the done check or a scan closed (tag auto-done) since the last morning brief of the profile, or the last day when there is none.
function closedSince(db: Database, profile: Profile, now: number) {
  const since = lastBrief(db, profile, now);
  const rows = db
    .prepare(
      "SELECT id, title, text, tags, updated_at, field_times FROM items WHERE deleted = 0 AND profile = ? AND status IN ('done', 'dismissed') AND tags LIKE '%auto-done%' ORDER BY updated_at",
    )
    .all(profile) as (Row & {
    id: string;
    text: string | null;
    tags: string | null;
    updated_at: number;
    field_times: string | null;
  })[];
  const closed = (r: (typeof rows)[number]) =>
    (JSON.parse(r.field_times || '{}') as Record<string, number>).status ?? r.updated_at;
  return rows
    .filter((r) => isAutoDone(r.tags) && !wasUnassigned(r.tags) && closed(r) >= since && closed(r) <= now)
    .map((r) => ({ ...r, reason: closedByCodex(r.tags, r.text)?.reason ?? '' }));
}

// The note left at the last wrap-up, today's meetings and free time, tasks due, overdue or without a date, tasks at risk this week, Slack asks to review, Slack promises of mine and meeting actions left from the last workday.
export function buildBrief(db: Database, profile: Profile, now = Date.now()): Brief {
  const start = new Date(now).setHours(0, 0, 0, 0);
  const end = new Date(now).setHours(24, 0, 0, 0);
  const busy = db
    .prepare(
      'SELECT id, title, starts_at, ends_at FROM meetings WHERE deleted = 0 AND profile = ? AND starts_at >= ? AND starts_at < ? ORDER BY starts_at',
    )
    .all(profile, start, end) as (Row & { id: string; starts_at: number; ends_at: number | null })[];
  // The personal brief leaves out events the work brief already lists, and copies of one event show once.
  const work =
    profile === 'personal'
      ? (db
          .prepare(
            "SELECT id, title, starts_at, ends_at FROM meetings WHERE deleted = 0 AND profile = 'work' AND starts_at >= ? AND starts_at < ?",
          )
          .all(start, end) as (Row & { id: string; starts_at: number; ends_at: number | null })[])
      : [];
  const meetings = uniqueEvents(busy.filter((m) => !isBlock(m.id) && (m.ends_at ?? m.starts_at) >= now)).filter(
    (m) => !work.some((w) => sameEvent(w, m)),
  );
  const timed = busy.filter((m) => m.ends_at != null && m.ends_at > m.starts_at && m.ends_at - m.starts_at < LONG);
  const gaps = workGaps(
    timed.map((m) => [m.starts_at, m.ends_at!] as Span),
    now,
  );
  const tasks = db
    .prepare(
      "SELECT id, title, text, at, rolls FROM items WHERE deleted = 0 AND profile = ? AND status = 'open' AND COALESCE(source, '') NOT IN ('calendar', 'meeting', 'slack') AND (at IS NULL OR at = '' OR CAST(at AS INTEGER) < ?) ORDER BY at IS NULL OR at = '', CAST(at AS INTEGER)",
    )
    .all(profile, end) as (Row & { id: string; at: number | null; rolls: number | null })[];
  const late = tasks.filter((t) => dated(t) && Number(t.at) < now).length;
  const due = tasks.filter(dated).length;
  const rolled = tasks.filter((t) => (t.rolls ?? 0) > 0).length;
  const slack = db
    .prepare(
      "SELECT i.id, i.title, i.text, i.people, COALESCE(r.at, i.updated_at) AS since FROM items i LEFT JOIN replies r ON r.profile = i.profile AND r.id = i.id WHERE i.deleted = 0 AND i.profile = ? AND i.source = 'slack' AND i.status IN ('suggested', 'open') ORDER BY since",
    )
    .all(profile) as (Row & { id: string; people: string | null; since: number })[];
  const said = slack.filter((r) => r.id.startsWith('said:')).reverse();
  const asks = slack.filter((r) => !r.id.startsWith('said:'));
  const older = asks.filter((a) => a.since < start);
  const today = asks.filter((a) => a.since >= start);
  const who = (a: (typeof asks)[number]) => (a.people ?? '').split(' · ')[0] || '?';
  const askTag = (a: (typeof asks)[number]) => ` (${who(a)}, ${age(now - a.since)})`;
  const left = db
    .prepare(
      "SELECT i.id, i.title, i.text, i.status, m.title AS meeting FROM items i JOIN meetings m ON m.profile = i.profile AND m.id = i.meeting_id WHERE i.deleted = 0 AND i.profile = ? AND i.status IN ('open', 'suggested') AND m.deleted = 0 AND m.starts_at >= ? AND m.starts_at < ? ORDER BY m.starts_at",
    )
    .all(profile, addWorkdays(start, -1), start) as (Row & { id: string; status: string; meeting: string | null })[];
  const closed = closedSince(db, profile, now);
  const maybe = maybeDone(db, profile, now);
  const noted = db
    .prepare(
      "SELECT text FROM briefs WHERE deleted = 0 AND profile = ? AND kind = 'wrapup' AND text <> '' AND from_at >= ? AND from_at < ? ORDER BY from_at DESC LIMIT 1",
    )
    .get(profile, addWorkdays(start, -1), start) as { text: string } | null;

  const span = (m: (typeof meetings)[number]) =>
    timed.includes(m) ? `${clock(m.starts_at)}-${clock(m.ends_at!)}` : 'All day';
  const lines: string[] = noted ? [`Yesterday you noted: ${noted.text}`, ''] : [];
  if (meetings.length) {
    lines.push(`Meetings · ${meetings.length}`);
    for (const m of meetings) lines.push(`${span(m)} ${m.title ?? 'Meeting'}`);
  }
  const free = gaps.reduce((n, [a, b]) => n + b - a, 0);
  lines.push(
    gaps.length
      ? `Free ${minutesText(Math.round(free / 60_000))}: ${gaps.map(([a, b]) => `${clock(a)}-${clock(b)}`).join(', ')}`
      : 'No free time 08:00-17:00',
  );
  if (tasks.length)
    lines.push(
      '',
      `Tasks · ${due} due today${tasks.length > due ? `, ${tasks.length - due} undated` : ''}${late ? `, ${late} overdue` : ''}${rolled ? `, ${rolled} rolled` : ''}`,
      ...top(
        tasks,
        (t) => `${dated(t) && Number(t.at) < now ? ' (overdue)' : ''}${t.rolls ? ` (rolled ${t.rolls}x)` : ''}`,
      ),
    );
  const risk = riskCount(db, profile, now);
  if (risk) lines.push('', `At risk: ${plural(risk, 'task')}`);
  const promises = latePromises(db, profile, now);
  const lateText = `${plural(promises, 'promise')} from others ${promises === 1 ? 'is' : 'are'} late`;
  if (promises) lines.push('', lateText);
  if (older.length) lines.push('', `Waiting from yesterday or older · ${older.length}`, ...top(older, askTag));
  if (today.length) lines.push('', `Slack asks to review · ${today.length}`, ...top(today, askTag));
  if (said.length) lines.push('', `You said · ${said.length}`, ...top(said));
  if (left.length)
    lines.push(
      '',
      `Still open from last workday · ${left.length}`,
      ...top(left, (a) => `${a.meeting ? ` (${a.meeting})` : ''}${a.status === 'suggested' ? ' (yours?)' : ''}`),
    );
  if (closed.length)
    lines.push('', `Closed by Codex · ${closed.length}`, ...top(closed, (c) => (c.reason ? ` (${c.reason})` : '')));
  if (maybe.length)
    lines.push('', `Maybe done · ${maybe.length}`, ...top(maybe, (m) => (m.meta ? ` (${m.meta})` : '')));
  const orUntitled = (r: Row) => shownTitle(r);
  // Duet's lock-screen line counts what waits on my reply, as the Reply queue does: suggested Slack and Gmail asks not rolled 3 times.
  const needs = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM items WHERE deleted = 0 AND profile = ? AND source IN ('slack', 'gmail') AND status = 'suggested' AND id NOT LIKE 'said:%' AND COALESCE(rolls, 0) < 3",
      )
      .get(profile) as { n: number }
  ).n;
  const rows = [
    ...section('note', noted ? [{ title: noted.text, meta: 'Yesterday you noted' }] : []),
    ...section(
      'meetings',
      meetings.map((m) => ({ title: m.title ?? 'Meeting', meta: span(m), meeting: m.id })),
    ),
    ...section('plan', [
      gaps.length
        ? {
            title: `Free ${minutesText(Math.round(free / 60_000))}`,
            meta: gaps.map(([a, b]) => `${clock(a)}-${clock(b)}`).join(', '),
          }
        : { title: 'No free time 08:00-17:00' },
      ...(risk ? [{ title: `${plural(risk, 'task')} at risk` }] : []),
      ...(promises ? [{ title: lateText }] : []),
    ]),
    ...section(
      'tasks',
      tasks.map((t) => ({
        title: orUntitled(t),
        item: t.id,
        meta: [dated(t) && Number(t.at) < now ? 'overdue' : '', t.rolls ? `rolled ${t.rolls}x` : '']
          .filter(Boolean)
          .join(', '),
      })),
    ),
    ...section(
      'waiting',
      older.map((a) => ({ title: orUntitled(a), item: a.id, meta: `${who(a)}, ${age(now - a.since)}` })),
    ),
    ...section(
      'asks',
      today.map((a) => ({ title: orUntitled(a), item: a.id, meta: `${who(a)}, ${age(now - a.since)}` })),
    ),
    ...section(
      'said',
      said.map((a) => ({ title: orUntitled(a), item: a.id })),
    ),
    ...section(
      'left',
      left.map((a) => ({
        title: orUntitled(a),
        item: a.id,
        meta: [a.meeting, a.status === 'suggested' ? 'yours?' : ''].filter(Boolean).join(', '),
      })),
    ),
    ...section(
      'closed',
      closed.map((c) => ({ title: orUntitled(c), item: c.id, meta: c.reason })),
    ),
    ...section(
      'maybe',
      maybe.map((m) => ({ title: orUntitled(m), item: m.id, meta: m.meta })),
    ),
  ];
  return {
    title: `Morning. ${plural(meetings.length, 'meeting')} and ${plural(due, 'task')} today${needs ? `, ${needs} ${needs === 1 ? 'needs' : 'need'} you` : ''}`,
    text: lines.join('\n'),
    rows,
    empty:
      !meetings.length &&
      !due &&
      !risk &&
      !promises &&
      !slack.length &&
      !left.length &&
      !closed.length &&
      !maybe.length,
  };
}

// Morning, Slack, ahead and wrap-up briefs past the keep window are no longer shown; their rows stay behind for sync without the text.
function pruneBriefs(db: Database, now = Date.now()) {
  const old = db
    .prepare(
      "SELECT id, profile FROM briefs WHERE deleted = 0 AND kind IN ('morning', 'slack', 'ahead', 'wrapup') AND to_at < ?",
    )
    .all(now - KEEP) as { id: string; profile: Profile }[];
  applyChanges(
    db,
    old.map((b) => ({
      table: 'briefs',
      id: b.id,
      profile: b.profile,
      deleted: true,
      updated_at: now,
      fields: { text: null, rows: null },
    })),
  );
}

// Before 09:00 a profile's brief waits until today's done check has finished, failed or been cut off by a hub restart,
// so what it closes is in the brief.
export function waitsForDoneCheck(db: Database, profile: Profile, now: number, hubStart?: number) {
  if (new Date(now).getHours() >= 9) return false;
  const paused = JSON.parse(getMeta(db, `paused:donecheck:${ACCOUNT_OF[profile]}`) ?? '{}') as { until?: number };
  if ((paused.until ?? 0) > now) return false;
  const tries = doneCheckTries(getMeta(db, `donecheck:${profile}:${ymd(now)}`), now, hubStart);
  if (tries == null) return true;
  if (tries.failed != null) return false;
  const scan = JSON.parse(getMeta(db, `scan:donecheck:${profile}`) ?? '{}') as { ok?: number; failed?: number };
  return Math.max(scan.ok ?? 0, scan.failed ?? 0) < new Date(now).setHours(0, 0, 0, 0);
}

// Weekdays from 08:00 until 17:00 each profile with something on gets one brief stored for the phone and one push; a failed
// push or an empty brief retries, so a calendar imported later that day still gets one.
export async function runBriefs(db: Database, now = Date.now(), push = pushNtfy) {
  if (!inWeekHours(now, 8, 17)) return [];
  pruneMeta(db, 'brief:', now - 2 * DAY);
  pruneBriefs(db, now);
  const sent: Profile[] = [];
  for (const profile of PROFILES) {
    const key = `brief:${profile}:${ymd(now)}`;
    if (getMeta(db, key) != null || waitsForDoneCheck(db, profile, now)) continue;
    const id = briefId(now);
    const b = buildBrief(db, profile, now);
    if (b.empty) continue;
    setMeta(db, key, String(now));
    if (!db.prepare('SELECT 1 FROM briefs WHERE profile = ? AND id = ?').get(profile, id)) {
      applyChanges(db, [
        {
          table: 'briefs',
          id,
          profile,
          updated_at: now,
          fields: {
            kind: 'morning',
            text: b.title,
            rows: JSON.stringify(b.rows),
            from_at: new Date(now).setHours(0, 0, 0, 0),
            to_at: now,
          },
        },
      ]);
    }
    if (await push(b.title, profile === 'work' ? 'Work' : 'Personal', b.text, '').catch(() => false))
      sent.push(profile);
    else deleteMeta(db, key);
  }
  return sent;
}

// With nothing open due today, the next day with work tasks in the coming week: its tasks, meetings and the Slack asks still open.
export function aheadDay(db: Database, now = Date.now()) {
  const end = new Date(now).setHours(24, 0, 0, 0);
  const open =
    "deleted = 0 AND profile = 'work' AND status = 'open' AND COALESCE(source, '') NOT IN ('calendar', 'meeting') AND at IS NOT NULL AND at <> ''";
  if (db.prepare(`SELECT 1 FROM items WHERE ${open} AND CAST(at AS INTEGER) < ?`).get(end)) return null;
  const first = db
    .prepare(
      `SELECT MIN(CAST(at AS INTEGER)) AS t FROM items WHERE ${open} AND CAST(at AS INTEGER) >= ? AND CAST(at AS INTEGER) < ?`,
    )
    .get(end, end + 7 * DAY) as { t: number | null };
  if (first.t == null) return null;
  const day = new Date(first.t).setHours(0, 0, 0, 0),
    after = new Date(day).setHours(24);
  const tasks = db
    .prepare(
      `SELECT title, text, people FROM items WHERE ${open} AND CAST(at AS INTEGER) >= ? AND CAST(at AS INTEGER) < ? ORDER BY COALESCE(CAST(priority AS INTEGER), 0) DESC, CAST(at AS INTEGER)`,
    )
    .all(day, after) as (Row & { text: string | null; people: string | null })[];
  const meetings = db
    .prepare(
      "SELECT id, title, starts_at, ends_at FROM meetings WHERE deleted = 0 AND profile = 'work' AND starts_at >= ? AND starts_at < ? ORDER BY starts_at",
    )
    .all(day, after) as (Row & { id: string; starts_at: number; ends_at: number | null })[];
  const asks = db
    .prepare(
      "SELECT title, text FROM items WHERE deleted = 0 AND profile = 'work' AND source = 'slack' AND status IN ('open', 'suggested') ORDER BY updated_at DESC LIMIT 10",
    )
    .all() as Row[];
  return { day, tasks, meetings: meetings.filter((m) => !isBlock(m.id)), asks };
}

function aheadPrompt(a: NonNullable<ReturnType<typeof aheadDay>>) {
  return [
    `Write a short summary of my work day on ${localDate(a.day)}: what I need to get done and what it is for, in 2 or 3 plain sentences addressed to me ("You need to ...").`,
    'Group related tasks into one point and lead with the most important. Name people only when a task is for them. Do not list every task, do not add advice, headings, bullets or em dashes. Reply with the summary only.',
    '',
    'Tasks:',
    ...a.tasks.map(
      (t) =>
        `- ${shownTitle(t)}${t.people ? ` (with ${t.people})` : ''}${t.text ? `: ${t.text.slice(0, 300).replace(/\s+/g, ' ')}` : ''}`,
    ),
    '',
    'Meetings:',
    ...(a.meetings.length ? a.meetings.map((m) => `- ${clock(m.starts_at)} ${m.title ?? 'Meeting'}`) : ['(none)']),
    '',
    'Slack asks still open:',
    ...(a.asks.length ? a.asks.map((t) => `- ${shownTitle(t)}`) : ['(none)']),
  ].join('\n');
}

// The next day's summary, written by Haiku and stored as an ahead brief for that day; written again when its tasks or meetings change, at most hourly.
export async function runAhead(
  db: Database,
  now = Date.now(),
  write = (prompt: string) => run(prompt, 'haiku', [], 1, () => false, []),
) {
  const a = aheadDay(db, now);
  if (!a) return null;
  const key = [...a.tasks.map((t) => t.title), ...a.meetings.map((m) => m.title)].join('|');
  const id = `ahead:${ymd(a.day)}`;
  if (getMeta(db, 'ahead:key') === `${id}:${key}` || now - Number(getMeta(db, 'ahead:last') ?? 0) < HOUR) return null;
  if (await scanPaused(db, ACCOUNT_OF.work, 'ahead', now)) return null;
  setMeta(db, 'ahead:last', String(now));
  const text = (await write(aheadPrompt(a))).replace(/\s*\u2014\s*/g, ', ');
  if (!text) return null;
  setMeta(db, 'ahead:key', `${id}:${key}`);
  applyChanges(db, [
    {
      table: 'briefs',
      id,
      profile: 'work',
      updated_at: now,
      fields: { kind: 'ahead', text, from_at: a.day, to_at: now },
    },
  ]);
  return text;
}

export function startBrief(db: () => Database, every = 60_000) {
  loop('brief', every, async () => {
    await runBriefs(db());
    await runAhead(db());
  });
}
