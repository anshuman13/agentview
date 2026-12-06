import type { Database } from 'bun:sqlite';
import { isBlock, shownTitle } from '../../../shared/util.js';
import { pushNtfy } from '../../../shared/node/ntfy.js';
import { deleteMeta, getMeta, pruneMeta, setMeta, textList, type Profile } from '../core/db.js';
import { rollOver } from './rollover.js';
import { flushHeld } from '../slack/hold.js';
import { HUB_URL } from '../slack/slack.js';
import { webUrl } from '../slack/slackSave.js';
import { loop } from '../core/once.js';
import { applyChanges } from '../core/sync.js';
import { inWeekHours } from '../core/time.js';
import { DAY } from '../../../shared/time.js';
import { QUIET, quiet } from '../../../shared/tasks/rules.js';

const BEFORE = 10 * 60_000;
// A task's remind is minutes before its due time to push; none is at the due time and a negative one is never.
const EARLY = 'IFNULL(CAST(remind AS INTEGER), 0)';
const ALERT = `(CAST(at AS INTEGER) - ${EARLY} * 60000)`;
const LATE = 5 * 60_000;
const FRESH = 2 * 3600_000;
// No pushes from 17:00 to 08:00; tasks that fell due in that time go out with the first check of the morning, also when
// the midnight rollover has already moved them to the same time today.
function taskSince(now: number) {
  const morning = new Date(now).setHours(QUIET.to, 0, 0, 0);
  return now - morning < FRESH
    ? Math.min(now - FRESH, new Date(morning - DAY).setHours(QUIET.from, 0, 0, 0))
    : now - FRESH;
}

type Meeting = {
  id: string;
  profile: string;
  title: string | null;
  starts_at: number | null;
  ends_at: number | null;
  people: string | null;
  calendar_url: string | null;
};
type Reminder = { key: string; title: string; body: string; url: string; actions?: string; keys?: string[] };

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// Same rule as the web: sentences ending in "?" and bullets under a "Questions" heading.
function questionsIn(...texts: (string | null)[]) {
  const out: string[] = [];
  for (const text of texts) addQuestions(text, out);
  return out;
}

// Adds the questions of one text to out, skipping ones already there; a "Questions" heading applies within its text.
function addQuestions(text: string | null, out: string[]) {
  let under = false;
  for (const raw of (text ?? '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = /^([-*\u2022]|\d+[.)])\s+/.test(line);
    const plain = line
      .replace(/^([-*\u2022]|\d+[.)]|#+)\s+/, '')
      .replace(/\*+/g, '')
      .replace(/\S+:\/\/\S+/g, '')
      .trim();
    if (!bullet) under = /^(open )?questions:?$/i.test(plain);
    const found = under && bullet ? [plain] : plain.split(/(?<=[.!?])\s+(?=[A-Z])/).filter((x) => x.endsWith('?'));
    for (const q of found.map((x) => x.trim()).filter((x) => x.length > 1)) if (!out.includes(q)) out.push(q);
  }
}

// The app makes the next copy of a repeating task when it is done, so a reminder offers no Done for one.
const repeats = (text: string | null) => /^\s*Repeats:/.test(text ?? '');

const section = (label: string, lines: string[]) =>
  lines.length
    ? `${label}:\n${lines
        .slice(0, 3)
        .map((l) => `- ${clip(l)}`)
        .join('\n')}`
    : '';

const hubAction = (label: string, path: string, profile: string, id: string) =>
  `http, ${label}, ${HUB_URL}${path}?profile=${profile}&id=${encodeURIComponent(id)}, method=POST, clear=true`;

export function finishTask(db: Database, profile: Profile, id: string, now = Date.now()) {
  if (!db.prepare('SELECT 1 FROM items WHERE profile = ? AND id = ? AND deleted = 0').get(profile, id)) return false;
  applyChanges(db, [{ table: 'items', id, profile, updated_at: now, fields: { status: 'done' } }]);
  return true;
}

export function snoozeTask(db: Database, profile: Profile, id: string, now = Date.now()) {
  if (!db.prepare('SELECT 1 FROM items WHERE profile = ? AND id = ? AND deleted = 0').get(profile, id)) return false;
  applyChanges(db, [
    { table: 'items', id, profile, updated_at: now, fields: { at: now + 3600_000, rolls: null, rolled_from: null } },
  ]);
  return true;
}

// A heads-up before each meeting that has something to prep (open actions, last decisions or questions, or a calendar link), a nudge once its transcript is read and
// has left me actions, and one when a task falls due. A meeting with nothing for me gets no nudge.
export function dueReminders(db: Database, now = Date.now()): Reminder[] {
  const sent = (key: string) => getMeta(db, `remind:${key}`) != null;
  return [...meetingReminders(db, now, sent), ...actionReminders(db, now, sent), ...taskReminders(db, now, sent)];
}

type Sent = (key: string) => boolean;

function meetingReminders(db: Database, now: number, sent: Sent): Reminder[] {
  const out: Reminder[] = [];
  const soon = (
    db
      .prepare(
        "SELECT * FROM meetings WHERE deleted = 0 AND starts_at > ? AND starts_at <= ? ORDER BY profile = 'work' DESC",
      )
      .all(now - LATE, now + BEFORE) as Meeting[]
  ).filter((m) => !isBlock(m.id));
  const seen = new Set<string>();
  for (const m of soon) {
    const key = `start:${m.id}:${m.starts_at}`;
    if (seen.has(key) || sent(key)) continue;
    seen.add(key);
    const reminder = meetingReminder(db, m, key, now);
    if (reminder) out.push(reminder);
  }
  return out;
}

// The heads-up for one meeting, or null when it has nothing to prep.
function meetingReminder(db: Database, m: Meeting, key: string, now: number): Reminder | null {
  const mins = Math.round(((m.starts_at ?? 0) - now) / 60_000);
  const open = db
    .prepare(
      "SELECT title, text FROM items WHERE deleted = 0 AND status = 'open' AND profile = ? AND meeting_id IN (SELECT id FROM meetings WHERE profile = ? AND title = ? AND id != ?)",
    )
    .all(m.profile, m.profile, m.title, m.id) as { title: string | null; text: string | null }[];
  const people = (() => {
    try {
      return (JSON.parse(m.people ?? '[]') as string[]).join(', ');
    } catch {
      return m.people;
    }
  })();
  const prev = db
    .prepare(
      'SELECT summary, notes, decisions FROM meetings WHERE deleted = 0 AND profile = ? AND title = ? AND id != ? AND starts_at < ? ORDER BY starts_at DESC LIMIT 1',
    )
    .get(m.profile, m.title, m.id, m.starts_at) as {
    summary: string | null;
    notes: string | null;
    decisions: string | null;
  } | null;
  const decided = prev ? textList(prev.decisions) : [];
  const questions = prev ? questionsIn(prev.summary, prev.notes) : [];
  const url = webUrl(m.calendar_url);
  if (!open.length && !decided.length && !questions.length && !url) return null;
  const body = [
    people && `With ${people}`,
    section('Open from last time', open.map(shownTitle)),
    section('Decided last time', decided),
    section('Open questions', questions),
  ]
    .filter(Boolean)
    .join('\n');
  return {
    key,
    title: `${m.title ?? 'Meeting'} ${mins < 1 ? 'starts now' : `in ${mins} min`}`,
    body,
    url: url ?? '',
    actions: url ? `view, Open, ${url}` : '',
  };
}

// A meeting that ended with open actions gets one "Review actions:" task in Meetings, once; closing it keeps it closed.
export function reviewTask(db: Database, m: Pick<Meeting, 'id' | 'profile' | 'title'>, now: number) {
  const id = `meeting-review:${m.id}`;
  if (db.prepare('SELECT 1 FROM items WHERE profile = ? AND id = ?').get(m.profile, id)) return;
  applyChanges(db, [
    {
      table: 'items',
      id,
      profile: m.profile as Profile,
      updated_at: now,
      fields: {
        title: `Review actions: ${m.title ?? 'a meeting'}`,
        source: 'meeting',
        status: 'open',
        at: null,
        group_name: 'Meetings',
      },
    },
  ]);
}

function actionReminders(db: Database, now: number, sent: Sent): Reminder[] {
  const out: Reminder[] = [];
  const read = db
    .prepare(
      "SELECT * FROM meetings WHERE deleted = 0 AND transcript = 'done' AND ends_at > ? AND CAST(json_extract(field_times, '$.transcript') AS INTEGER) > ?",
    )
    .all(now - DAY, taskSince(now)) as Meeting[];
  for (const m of read) {
    const key = `actions:${m.profile}:${m.id}`;
    if (sent(key)) continue;
    const open = db
      .prepare(
        "SELECT title, text, status FROM items WHERE deleted = 0 AND status IN ('open', 'suggested') AND profile = ? AND meeting_id = ?",
      )
      .all(m.profile, m.id) as { title: string | null; text: string | null; status: string }[];
    if (!open.length) continue;
    reviewTask(db, m, now);
    const review = open.filter((a) => a.status === 'suggested').length;
    out.push({
      key,
      title: `${open.length} for you from ${m.title ?? 'a meeting'}${review ? ` · ${review} to confirm` : ''}`,
      body: open.map((a) => `- ${shownTitle(a)}${a.status === 'suggested' ? ' (yours?)' : ''}`).join('\n'),
      url: '',
    });
  }
  return out;
}

// Tasks falling due, one push per task, or one per profile when two or more fall due together.
function taskReminders(db: Database, now: number, sent: Sent): Reminder[] {
  const tasks = db
    .prepare(
      `SELECT id, profile, title, text, at FROM items WHERE deleted = 0 AND status = 'open' AND COALESCE(source, '') NOT IN ('calendar', 'meeting') AND ${EARLY} >= 0 AND ((${ALERT} > ?1 AND ${ALERT} <= ?2) OR (?4 AND rolled_from IS NOT NULL AND ${ALERT} - ?3 > ?1 AND ${ALERT} - ?3 <= ?2))`,
    )
    .all(taskSince(now), now, DAY, inWeekHours(now, 0, 24) ? 1 : 0) as {
    id: string;
    profile: string;
    title: string | null;
    text: string | null;
    at: number;
  }[];
  const byProfile = new Map<string, Reminder[]>();
  for (const t of tasks) {
    const key = `task:${t.profile}:${t.id}:${Number(t.at)}`;
    if (sent(key)) continue;
    const first = (t.text ?? '')
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean);
    const time = new Date(Number(t.at)).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    byProfile.set(t.profile, [
      ...(byProfile.get(t.profile) ?? []),
      {
        key,
        title: shownTitle(t),
        body: [`Due ${time}`, first && clip(first, 120)].filter(Boolean).join('\n'),
        url: '',
        actions: [
          !repeats(t.text) && hubAction('Done', '/task/done', t.profile, t.id),
          hubAction('Snooze 1h', '/task/snooze', t.profile, t.id),
        ]
          .filter(Boolean)
          .join('; '),
      },
    ]);
  }
  return groupTasks(byProfile);
}

function groupTasks(byProfile: Map<string, Reminder[]>): Reminder[] {
  const out: Reminder[] = [];
  for (const [profile, group] of byProfile) {
    if (group.length < 2) {
      out.push(...group);
      continue;
    }
    const lines = group.slice(0, 5).map((r) => `- ${r.title}`);
    if (group.length > 5) lines.push(`+${group.length - 5} more`);
    out.push({
      key: group[0].key,
      keys: group.map((r) => r.key),
      title: `${group.length} ${profile} tasks due`,
      body: lines.join('\n'),
      url: '',
    });
  }
  return out;
}

export function startReminders(db: () => Database, every = 60_000) {
  loop('reminders', every, async () => {
    rollOver(db());
    pruneMeta(db(), 'remind:', Date.now() - 2 * DAY);
    if (quiet(Date.now())) return;
    await flushHeld(db());
    for (const r of dueReminders(db())) {
      const keys = (r.keys ?? [r.key]).map((k) => `remind:${k}`);
      for (const key of keys) setMeta(db(), key, String(Date.now()));
      if (!(await pushNtfy(r.title, '', r.body, r.url, r.actions).catch(() => false)))
        for (const key of keys) deleteMeta(db(), key);
    }
  });
}
