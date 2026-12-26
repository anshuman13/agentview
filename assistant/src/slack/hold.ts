import type { Database } from 'bun:sqlite';
import { isBlock } from '../../../shared/util.js';
import { pushNtfy } from '../../../shared/node/ntfy.js';
import { type PushExtra, view } from '../../../shared/node/pushPayload.js';
import { heldNow, NEVER } from '../focus/rules.js';
import { HELD as KEY, MAIL_QUEUE, SLACK_QUEUE } from '../morning/told.js';
import { PROFILE } from './slackSave.js';

const ALL_DAY = 20 * 3600_000;
// While ntfy fails the list is never cleared, so it keeps only the newest.
const MAX_HELD = 20;

type Held = {
  title: string;
  chat: string;
  meeting: string;
  id?: string;
  body?: string;
  url?: string;
  actions?: string;
};
// Up to this many held asks go out one by one after the meeting, each with its own actions; more fold into one push.
const FEW = 3;

// Made from the ask's id when it is sent, so an ask held by an older version has its target too.
const askExtra = (id?: string): PushExtra => ({
  kind: 'needs',
  target: id ? { type: 'task', id, profile: PROFILE } : view('tasks'),
});

export function meetingAt(db: Database, now: number) {
  const rows = db
    .prepare(
      "SELECT id, title FROM meetings WHERE deleted = 0 AND starts_at <= ? AND ends_at > ? AND ends_at - starts_at < ? AND COALESCE(people, '') <> '[]'",
    )
    .all(now, now, ALL_DAY) as { id: string; title: string | null }[];
  return rows.find((m) => !isBlock(m.id));
}

export const heldPushes = (db: Database): Held[] => {
  try {
    return JSON.parse(
      (db.prepare('SELECT value FROM meta WHERE key = ?').get(KEY) as { value: string } | null)?.value ?? '[]',
    );
  } catch {
    return [];
  }
};

export async function pushOrHold(
  db: Database,
  title: string,
  chat: string,
  body: string,
  url: string,
  actions: string,
  now = Date.now(),
  id?: string,
  urgent = false,
) {
  const m = meetingAt(db, now);
  if (!m || urgent) return pushNtfy(title, chat, body, url, actions, askExtra(id));
  const list = [...heldPushes(db), { title, chat, meeting: m.title ?? 'a meeting', id, body, url, actions }].slice(
    -MAX_HELD,
  );
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(KEY, JSON.stringify(list));
  return true;
}

export function heldDue(db: Database, now = Date.now()) {
  const all = heldPushes(db);
  if (!all.length || meetingAt(db, now)) return null;
  const live = db.prepare("SELECT 1 FROM items WHERE id = ? AND deleted = 0 AND status IN ('suggested', 'open')");
  const list = all.filter((h) => !h.id || live.get(h.id));
  const meeting = all[all.length - 1].meeting;
  return {
    raw: all.length,
    count: list.length,
    list,
    title: `${list.length} urgent while you were in ${meeting}`,
    body: list.map((h) => `- ${h.title}${h.chat ? ` (${h.chat})` : ''}`).join('\n'),
  };
}

async function pushDue(due: NonNullable<ReturnType<typeof heldDue>>) {
  if (!due.count) return true;
  if (due.count > FEW) return pushNtfy(due.title, '', due.body, '', '', askExtra()).catch(() => false);
  const sent = await Promise.all(
    due.list.map((h) =>
      pushNtfy(h.title, h.chat, h.body ?? '', h.url ?? '', h.actions ?? '', askExtra(h.id)).catch(() => false),
    ),
  );
  return sent.every(Boolean);
}

// Clears only the entries it examined, so one held while the push was on its way stays for the next.
export async function flushHeld(db: Database, now = Date.now()) {
  const due = heldDue(db, now);
  const seen = due
    ? heldPushes(db)
        .slice(0, due.raw)
        .map((h) => JSON.stringify(h))
    : [];
  if (!due || !(await pushDue(due))) return;
  const left = heldPushes(db).filter((h) => !seen.includes(JSON.stringify(h)));
  if (left.length) db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(KEY, JSON.stringify(left));
  else db.prepare('DELETE FROM meta WHERE key = ?').run(KEY);
}

const MAX_QUEUED = 20;

function readQueue<T>(db: Database, key: string): T[] {
  try {
    const kept = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | null;
    return JSON.parse(kept?.value ?? '[]');
  } catch {
    // A broken saved queue starts empty.
    return [];
  }
}

function saveQueue(db: Database, key: string, queue: unknown[]) {
  if (queue.length)
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, JSON.stringify(queue));
  else db.prepare('DELETE FROM meta WHERE key = ?').run(key);
}

// The morning's one notification stands for the night. What is held until later today keeps its place, as the brief
// leaves it out.
export function dropNight(db: Database, now: number) {
  saveQueue(db, KEY, []);
  for (const key of [SLACK_QUEUE, MAIL_QUEUE]) {
    const later = readQueue<{ id: string }>(db, key).filter((a) => {
      const at = heldNow(db, a.id, now);
      return at !== null && at !== NEVER;
    });
    saveQueue(db, key, later);
  }
}

const isOpen = (db: Database, id: string) =>
  !!db.prepare("SELECT 1 FROM items WHERE id = ? AND deleted = 0 AND status IN ('suggested', 'open')").get(id);

// What Mordin brings up later keeps its place until then.
export async function pushQueued<T extends { id: string }>(
  db: Database,
  key: string,
  urgent: T[],
  inHours: boolean,
  send: (a: T) => Promise<boolean>,
  now = Date.now(),
) {
  let queue = readQueue<T>(db, key);
  for (const a of urgent) if (!queue.some((q) => q.id === a.id)) queue.push(a);
  queue = queue.slice(-MAX_QUEUED);
  if (inHours) {
    const timed = queue.map((a) => ({ a, at: isOpen(db, a.id) ? heldNow(db, a.id, now) : NEVER }));
    const left: T[] = [];
    for (const { a, at } of timed.filter((t) => t.at !== NEVER))
      if (at || !(await send(a).catch(() => false))) left.push(a);
    queue = left;
  }
  saveQueue(db, key, queue);
}
