import type { Database } from 'bun:sqlite';
import path from 'node:path';
import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { ACCOUNT_OF } from './calendar.js';
import { scanPaused } from '../core/claude.js';
import { pushOrHold, pushQueued } from '../slack/hold.js';
import { readJsonSync } from '../../../shared/node/json.js';
import { shownTitle, ymd } from '../../../shared/util.js';
import { DB_DIR, getMeta, setMeta } from '../core/db.js';
import { DRAFT_DESC, DRAFT_STEP, contextTool, slotsTool } from '../slack/draft.js';
import { HUB_URL, pushHours, run } from '../slack/slack.js';
import { voiceLines } from '../slack/voice.js';
import { PROFILE, Solution, expireSuggested, saidId, solutionsJson, webUrl } from '../slack/slackSave.js';
import { seenItems } from '../core/seen.js';
import { runScan, startScan } from '../core/scan.js';
import { applyChanges, type Change } from '../core/sync.js';
import { autoClose, closableRow } from '../core/autoClose.js';
import { addWorkdays, localDate, parseWhen } from '../core/time.js';
import { DAY, MIN } from '../../../shared/time.js';

const EVERY = 30 * MIN;
const GMAIL = 'mcp__claude_ai_Gmail__';
const READ_TOOLS = ['search_threads', 'get_thread'].map((t) => GMAIL + t);
// Local midnight of the day of t, or of a later day, in epoch seconds: Gmail reads after:/before: dates as midnight Pacific.
const dayStart = (t: number, days = 0) => Math.floor(new Date(t).setHours(24 * days, 0, 0, 0) / 1000);

// Kept outside the repo in ~/.agentview/assistant/gmail.json: my address, and the hours pushes may go out.
type GmailConfig = { me: string; push?: { from: number; to: number } };

function gmailConfig(file = path.join(DB_DIR, 'gmail.json')): GmailConfig | null {
  const c = readJsonSync<GmailConfig | null>(file, null);
  return typeof c?.me === 'string' && c.me.includes('@') ? c : null;
}

const Ask = z.object({
  thread_id: z.string().describe('The Gmail thread id'),
  url: z.string().optional().describe('The viewUrl of the thread, when the tool returned one'),
  from: z.string().describe('Who wrote, by name'),
  title: z.string().describe('Short imperative task for me'),
  quote: z.string().describe('The key sentence of the mail'),
  urgent: z
    .boolean()
    .describe('True only if someone is blocked on me, there is a deadline today, or I was asked more than once'),
  draft: z.string().optional().describe(DRAFT_DESC),
  solutions: z
    .array(Solution)
    .optional()
    .describe('Up to 3 different replies I could send, best first; the first is the draft. Leave out with no draft.'),
});
const Said = z.object({
  thread_id: z.string().describe('The Gmail thread id'),
  url: z.string().optional().describe('The viewUrl of the thread, when the tool returned one'),
  to: z.string().describe('Who I promised it to, by name'),
  title: z.string().describe('Short imperative task for me, like "Send Kim the draft"'),
  quote: z.string().describe('My sentence with the promise'),
  due: z
    .string()
    .optional()
    .describe(
      'When I said it would be done, as YYYY-MM-DD or YYYY-MM-DDTHH:MM local time; leave out when I named no time',
    ),
});
const Sent = z.object({
  thread_id: z.string().describe('The Gmail thread id'),
  url: z.string().optional().describe('The viewUrl of the thread, when the tool returned one'),
  to: z.string().describe('Who I asked, by name'),
  subject: z.string().describe('The subject of the thread'),
  sent_at: z.string().describe('When I sent my last message, as YYYY-MM-DDTHH:MM local time'),
});
type MailScan = {
  asks: z.infer<typeof Ask>[];
  answered: string[];
  fulfilled?: string[];
  said?: z.infer<typeof Said>[];
  waiting?: z.infer<typeof Sent>[];
  replied?: string[];
};
// A thread where I asked something and nobody has replied yet.
export type Unanswered = { thread: string; url: string; to: string; subject: string; sent_at: number };

const threadOk = (id: string) => /^[A-Za-z0-9_-]+$/.test(id);
export const mailId = (thread: string) => `gmail:${thread}`;
export const GMAIL_THREAD = 'https://mail.google.com/mail/u/0/#all/';
export const gmailThreadUrl = (thread: string) => `${GMAIL_THREAD}${thread}`;
const threadUrl = (thread: string, url?: string) => webUrl(url) ?? gmailThreadUrl(thread);

// What saving one scan shares between its steps: the item lookup, the changes so far and the items seen before.
type MailSave = {
  has: ReturnType<Database['prepare']>;
  changes: Change[];
  seen: ReturnType<typeof seenItems>;
  now: number;
};

// True when id is already an item, already in this scan's changes, or was seen before with this title and people.
function known(s: MailSave, id: string, title: string, people: string) {
  return Boolean(s.has.get(PROFILE, id)) || s.changes.some((c) => c.id === id) || s.seen.known(id, title, people);
}

// Adds mail that needs me as open tasks in the Mail group, skipping threads answered in the same scan.
function addAsks(s: MailSave, asks: MailScan['asks'], answered: Set<string>) {
  const urgent: (MailScan['asks'][number] & { id: string; link: string })[] = [];
  let added = 0;
  for (const a of asks) {
    if (!threadOk(a.thread_id) || answered.has(a.thread_id)) continue;
    const id = mailId(a.thread_id);
    const people = a.from.trim();
    if (known(s, id, a.title, people)) continue;
    s.seen.add(id, a.title, people);
    const link = threadUrl(a.thread_id, a.url);
    s.changes.push({
      table: 'items',
      id,
      profile: PROFILE,
      updated_at: s.now,
      fields: {
        title: a.title.trim(),
        text: a.quote.trim(),
        source: 'gmail',
        source_url: link,
        people,
        at: null,
        status: 'open',
        draft: a.draft?.trim() || a.solutions?.[0]?.draft.trim() || null,
        solutions: solutionsJson(a.draft, a.solutions),
        group_name: 'Mail',
      },
    });
    added++;
    if (a.urgent) urgent.push({ ...a, id, link });
  }
  return { added, urgent };
}

// Adds my promises as suggested items, due when the promise named a time.
function addSaid(s: MailSave, said: NonNullable<MailScan['said']>) {
  let count = 0;
  for (const p of said) {
    if (!threadOk(p.thread_id)) continue;
    const id = saidId(mailId(p.thread_id));
    const people = p.to.trim();
    if (known(s, id, p.title, people)) continue;
    s.seen.add(id, p.title, people);
    s.changes.push({
      table: 'items',
      id,
      profile: PROFILE,
      updated_at: s.now,
      fields: {
        title: p.title.trim(),
        text: p.quote.trim(),
        source: 'gmail',
        source_url: threadUrl(p.thread_id, p.url),
        people,
        at: parseWhen(p.due),
        status: 'suggested',
      },
    });
    count++;
  }
  return count;
}

// Saves one scan: mail that needs me and my promises as items to review, and closes the asks I have since answered.
export function saveMail(db: Database, r: MailScan, now = Date.now()) {
  const changes: Change[] = expireSuggested(db, 'gmail', now);
  const save: MailSave = {
    has: db.prepare('SELECT status FROM items WHERE profile = ? AND id = ?'),
    changes,
    seen: seenItems(db, PROFILE, now),
    now,
  };
  const { added, urgent } = addAsks(save, r.asks, new Set(r.answered));
  const said = addSaid(save, r.said ?? []);
  const row = closableRow(db);
  const close = (id: string, from: string[], reason: string, thread: string) => {
    const c = autoClose(row(PROFILE, id), from, reason, threadUrl(thread), now);
    if (c && !changes.some((x) => x.id === id)) changes.push(c);
  };
  for (const thread of r.answered)
    if (threadOk(thread)) close(mailId(thread), ['suggested', 'unassigned', 'open'], 'Answered by mail', thread);
  for (const thread of r.fulfilled ?? [])
    if (threadOk(thread)) close(saidId(mailId(thread)), ['suggested', 'open'], 'Done by mail', thread);
  applyChanges(db, changes);
  return { added, urgent, said };
}

const WAIT_WORKDAYS = 3;
const WAIT_MAX = 14 * DAY;
const WAITING_ID = 'gmail:waiting';

export function unanswered(db: Database): Unanswered[] {
  const row = db
    .prepare('SELECT text FROM briefs WHERE profile = ? AND id = ? AND deleted = 0')
    .get(PROFILE, WAITING_ID) as { text: string | null } | null;
  try {
    const list = JSON.parse(row?.text ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// Keeps my sent questions with no reply after three workdays in one brief row, dropping them on a reply or after 14 days.
export function saveWaiting(db: Database, found: z.infer<typeof Sent>[], replied: string[], now = Date.now()) {
  const old = unanswered(db);
  const list = new Map(old.map((w) => [w.thread, w]));
  for (const f of found) {
    const sent = parseWhen(f.sent_at);
    if (!threadOk(f.thread_id) || sent == null) continue;
    list.set(f.thread_id, {
      thread: f.thread_id,
      url: threadUrl(f.thread_id, f.url),
      to: f.to.trim(),
      subject: f.subject.trim(),
      sent_at: list.get(f.thread_id)?.sent_at ?? sent,
    });
  }
  const gone = new Set(replied);
  const keep = [...list.values()]
    .filter((w) => !gone.has(w.thread) && now - w.sent_at <= WAIT_MAX && addWorkdays(w.sent_at, WAIT_WORKDAYS) <= now)
    .sort((a, b) => a.sent_at - b.sent_at);
  if (JSON.stringify(keep) !== JSON.stringify(old))
    applyChanges(db, [
      {
        table: 'briefs',
        id: WAITING_ID,
        profile: PROFILE,
        updated_at: now,
        fields: { kind: 'waiting', text: JSON.stringify(keep), from_at: null, to_at: now },
      },
    ]);
  return keep;
}

// One Haiku pass over the inbox since the last pass. Read only: the prompt and the allowed tools never send or change mail.
async function scanGmail(db: Database, c: GmailConfig, now = Date.now()) {
  const since = Math.max(Number(getMeta(db, 'gmail:last') ?? 0), now - 3 * DAY);
  const open = db
    .prepare(
      "SELECT id, title, text, people FROM items WHERE profile = ? AND deleted = 0 AND source = 'gmail' AND id NOT LIKE 'said:%' AND status IN ('suggested', 'open') AND updated_at > ?",
    )
    .all(PROFILE, now - 7 * DAY) as { id: string; title: string | null; text: string | null; people: string }[];
  const promises = db
    .prepare(
      "SELECT id, title, text, people FROM items WHERE profile = ? AND deleted = 0 AND source = 'gmail' AND id LIKE 'said:gmail:%' AND status IN ('suggested', 'open')",
    )
    .all(PROFILE) as { id: string; title: string | null; text: string | null; people: string }[];
  const waiting = unanswered(db);
  const daily = getMeta(db, 'gmail:waiting') !== ymd(now, '/');
  const unix = Math.floor(since / 1000);
  let saved: MailScan | null = null;
  const save = tool(
    'save_mail',
    'Save what you found. Call once at the end.',
    {
      asks: z.array(Ask),
      answered: z.array(z.string()).describe('Thread ids from the open asks that I have replied to since'),
      fulfilled: z.array(z.string()).describe('Thread ids from my open promises that my mail shows I have done'),
      said: z.array(Said).describe('Things I promised to do in my own mail'),
      waiting: z.array(Sent).describe('Threads from the unanswered search where I asked something and nobody replied'),
      replied: z.array(z.string()).describe('Thread ids from my waiting list that someone has replied to'),
    },
    async (a) => {
      saved = a;
      return { content: [{ type: 'text', text: 'saved' }] };
    },
  );
  const prompt = [
    `I am ${c.me}. Read what is new in my Gmail inbox since ${new Date(since).toISOString()}. Only read: never send, reply, draft, label, archive or trash anything.`,
    `1. search_threads with query "in:inbox after:${unix} -category:promotions -category:social -category:updates -category:forums", view THREAD_VIEW_SUMMARY, pageSize 30.`,
    `2. search_threads with query "from:me after:${unix}", view THREAD_VIEW_SUMMARY, pageSize 30, to see what I wrote and which threads I replied to.`,
    ...(daily
      ? [
          `3. search_threads with query "from:me after:${dayStart(now - 14 * DAY)} before:${dayStart(addWorkdays(now, -WAIT_WORKDAYS), 1)}", view THREAD_VIEW_SUMMARY, pageSize 50, for unanswered mail.`,
        ]
      : []),
    'Make these searches in parallel in one turn. Read a thread with get_thread, messageFormat PLAIN_TEXT, only when the summary is not enough to tell whether it asks something of me or what I promised.',
    '',
    'Add an ask only when a person wrote to me and clearly asks me to do, answer, review or decide something, and the newest message in the thread is not from me.',
    'Skip newsletters, notifications, receipts, calendar invites and replies, mailing lists, and anything sent by a system or a no-reply address. Skip mail older than the time above and anything already in my open asks.',
    'Use the thread id, and the thread viewUrl when the tool returns one.',
    DRAFT_STEP,
    ...voiceLines(db),
    ...(open.length ? ['In answered, list thread ids of the open asks below that appear in my sent search.'] : []),
    ...(promises.length
      ? ['In fulfilled, list thread ids of my open promises below where my sent mail shows I did what I promised.']
      : []),
    `In said, add each new mail of mine that commits me to do something ("I'll send it tomorrow", "will get back to you"). Skip promises I kept later in the same thread. Today is ${localDate(now)}; set due only when I named a time.`,
    ...(daily
      ? [
          'In waiting, add threads from the unanswered search where the newest message is mine, it asks a person a question or for something, and nobody has replied since. Skip mail to systems, mailing lists and calendar replies.',
        ]
      : []),
    ...(waiting.length
      ? [
          'In replied, list thread ids from my waiting list below that have a newer message from someone else in any search.',
        ]
      : []),
    '',
    'Open asks:',
    ...(open.length ? open.map((a) => `- ${a.id.slice('gmail:'.length)} ${a.people}: ${shownTitle(a)}`) : ['(none)']),
    '',
    ...(promises.length
      ? [
          'My open promises:',
          ...promises.map((p) => `- ${p.id.slice('said:gmail:'.length)} ${p.people}: ${shownTitle(p)}`),
          '',
        ]
      : []),
    ...(waiting.length ? ['My waiting list:', ...waiting.map((w) => `- ${w.thread} ${w.to}: ${w.subject}`), ''] : []),
    'Then call save_mail exactly once and stop. Do not use the em dash character.',
  ].join('\n');
  await run(prompt, 'haiku', [save, contextTool(db, now), slotsTool(db, now)], 30, () => saved != null, READ_TOOLS);
  if (!saved) throw new Error('Haiku did not save the mail scan');
  const r = saveMail(db, saved, now);
  const left = saveWaiting(db, (saved as MailScan).waiting ?? [], (saved as MailScan).replied ?? [], now);
  setMeta(db, 'gmail:last', String(now));
  if (daily) setMeta(db, 'gmail:waiting', ymd(now, '/'));
  return { ...r, waiting: left.length };
}

async function pushUrgent(
  db: Database,
  c: GmailConfig,
  urgent: Awaited<ReturnType<typeof scanGmail>>['urgent'],
  now = Date.now(),
) {
  await pushQueued(db, 'gmail:unpushed', urgent, pushHours(c, now), (a) => {
    const accept = `http, Make task, ${HUB_URL}/gmail/accept?id=${encodeURIComponent(a.id)}, method=POST, clear=true`;
    return pushOrHold(
      db,
      `${a.from}: ${a.title}`,
      'Gmail',
      a.quote,
      a.link,
      `view, Open, ${a.link}; ${accept}`,
      now,
      a.id,
    );
  });
}

// One Gmail scan with its urgent pushes, returning its counts.
async function gmailOnce(db: Database) {
  const c = gmailConfig();
  if (!c) throw new Error('Gmail is not set up');
  const r = await scanGmail(db, c);
  console.log(`gmail: ${r.added} asks, ${r.said} promises, ${r.waiting} waiting, ${r.urgent.length} urgent`);
  await pushUrgent(db, c, r.urgent);
  return { asks: r.added, promises: r.said, waiting: r.waiting };
}

export const gmailScan = {
  setUp: () => gmailConfig() != null,
  paused: (db: Database) => scanPaused(db, ACCOUNT_OF[PROFILE], 'gmail'),
  run: (db: Database) => runScan(db, 'gmail', () => gmailOnce(db)),
};

// Reads every half hour from 07:00 to 19:00 on weekdays; pushes only inside the configured hours.
export const startGmail = (db: () => Database) => startScan('gmail', gmailScan, EVERY, db);
