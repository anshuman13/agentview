import { hashId } from '../../../shared/node/ids.js';
import type { Database } from 'bun:sqlite';
import { z } from 'zod';
import { DRAFT_DESC, liveClaims } from './draft.js';

// Tag on an ask the bot should not answer for me: it needs my decision or is urgent.
export const NEEDS_ME = 'needs-you';
export const needsMe = (tier?: string | null) => tier === 'hold' || tier === 'escalate';
const FAQ_TAG = 'faq';
const SURE = 0.8;
// A tier answer the draft rests on a live wiki claim with high confidence: an FAQ answer I can send without reading.
const sureAnswer = (db: Database, a: { tier?: string | null; confidence?: number | null; claims?: string[] | null }) =>
  a.tier === 'answer' && (a.confidence ?? 0) >= SURE && liveClaims(db, a.claims ?? []).length > 0;
// Access and limit asks are tagged so the apps can batch them: I grant those in one sitting in an admin console.
const ADMIN_KINDS = ['access', 'limit'] as const;
export const askTags = (
  db: Database,
  a: { tier?: string | null; confidence?: number | null; claims?: string[] | null; kind?: string | null },
) =>
  [needsMe(a.tier) ? NEEDS_ME : '', sureAnswer(db, a) ? FAQ_TAG : '', ADMIN_KINDS.find((k) => k === a.kind) ?? '']
    .filter(Boolean)
    .join(' ') || null;
import { getMeta, setMeta } from '../core/db.js';
import { applyChanges, type Change } from '../core/sync.js';
import { autoClose, closableRow, type Closable } from '../core/autoClose.js';
import { ymd } from '../../../shared/util.js';
import { parseWhen } from '../core/time.js';
import { DAY } from '../../../shared/time.js';
import { seenItems } from '../core/seen.js';

export const PROFILE = 'work' as const;

export const Chat = z.object({
  id: z.string().describe('Slack channel or DM id, like C0123 or D0123'),
  name: z.string().describe('#channel-name, or the other person for a DM'),
  kind: z.enum(['dm', 'channel', 'mention']),
  url: z.string().optional().describe('Permalink to the newest message'),
  summary: z
    .string()
    .describe(
      'The updated running summary: what is going on, who waits on me, what was decided. At most 3 short sentences.',
    ),
  new_messages: z.number().describe('How many new messages you read in this chat since the last pass'),
  waiting: z
    .boolean()
    .optional()
    .describe(
      'DMs only: true when the other person sent the last message, it asks something of me and I have not replied; thanks, a greeting or an FYI is not waiting',
    ),
});
export const Solution = z.object({
  label: z.string().describe('Two to four words naming the reply, like "Send the link"'),
  draft: z.string().describe('The reply text'),
});
export type Solution = z.infer<typeof Solution>;
export const Ask = z.object({
  url: z.string().describe('Permalink of the message'),
  from: z.string().describe('Who asked'),
  from_id: z.string().optional().describe('Slack user id of who asked, like U0123ABC'),
  chat: z.string().describe('#channel-name, or "DM" for a direct message; never an id'),
  title: z.string().describe('Short imperative task for me'),
  quote: z.string().describe('The key sentence of the message'),
  urgent: z
    .boolean()
    .describe(
      'True only if someone is blocked on me, there is a deadline today, an incident, or I was pinged more than once',
    ),
  draft: z.string().optional().describe(DRAFT_DESC),
  solutions: z
    .array(Solution)
    .optional()
    .describe('Up to 3 different replies I could send, best first; the first is the draft. Leave out with no draft.'),
  tier: z
    .enum(['answer', 'hold', 'escalate'])
    .optional()
    .describe(
      'answer: the thread or ask_context fully answers it as a fact. hold: it needs my decision, approval, review, estimate, opinion, access I grant, or a meeting. escalate: an incident or outage, anything urgent, HR or legal, my manager or a listed person, or someone outside the company.',
    ),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('How sure you are that the draft is correct and complete, 0 to 1'),
  why: z.string().optional().describe('One line on the tier and confidence'),
  answered_by_other: z
    .boolean()
    .optional()
    .describe('True when someone other than me already answered it in the thread'),
  claims: z.array(z.string()).optional().describe('Ids of the wiki claims from ask_context the draft rests on'),
  external: z
    .boolean()
    .optional()
    .describe(
      'True when the channel is shared with another company (Slack Connect) or who asked is a guest or outside the company',
    ),
  kind: z
    .enum(['access', 'limit', 'other'])
    .optional()
    .describe(
      'access: they want an invite, seat, account, plan move, connector or permission that I grant. limit: they want a higher usage or spend limit. other: anything else.',
    ),
  steps: z
    .array(z.object({ text: z.string(), done: z.boolean() }))
    .optional()
    .describe(
      'Give at most 4 steps toward settling the ask, in order. done true: read-only work you did this pass, with its result in the text (read the thread, found the FAQ claim or link, found the owner, found free slots). done false: what waits for me to do or approve (grant access, decide, review, confirm the answer, ask the owner). Never mark an action in Slack or another system as done. Sending the draft is not a step.',
    ),
});
// A DM or mention the scan read and did not add as an ask.
export const Ignored = z.object({
  url: z.string().describe('Permalink of the message'),
  from: z.string().describe('Who wrote it'),
  gist: z.string().describe('One line, at most 12 words'),
});
// A commitment I made myself, like "I'll send it tomorrow".
export const Said = z.object({
  url: z.string().describe('Permalink of my message'),
  to: z.string().describe('Who I promised it to'),
  chat: z.string().describe('#channel-name, or "DM" for a direct message; never an id'),
  title: z.string().describe('Short imperative task for me, like "Send Kim the draft"'),
  quote: z.string().describe('My sentence with the promise'),
  due: z
    .string()
    .optional()
    .describe(
      'When I said it would be done, as YYYY-MM-DD or YYYY-MM-DDTHH:MM local time; leave out when I named no time',
    ),
});
export const Detail = z.object({
  id: z.string().describe('The id in brackets of the open ask or tracked task'),
  note: z
    .string()
    .describe('The new detail in one sentence: a date, a requirement, a link, a change of scope or who owns it'),
  from: z.string().describe('Who said it'),
  url: z.string().describe('Permalink of the message'),
});
export const Decided = z.object({
  text: z.string().describe('What was decided, in one short line'),
  channel: z.string().describe('#channel-name; never an id'),
  url: z.string().describe('Permalink of the message with the decision'),
  time: z.string().describe('When it was decided, as YYYY-MM-DDTHH:MM local time'),
});
export type ScanResult = {
  chats: (Omit<z.infer<typeof Chat>, 'new_messages'> & { new_messages?: number })[];
  asks: z.infer<typeof Ask>[];
  answered: string[];
  fulfilled?: string[];
  details?: z.infer<typeof Detail>[];
  said?: z.infer<typeof Said>[];
  ignored?: z.infer<typeof Ignored>[];
  decisions?: z.infer<typeof Decided>[];
  channels?: { name: string; id: string }[];
  commands?: { text: string; url: string }[];
};

// Permalinks come from the model, so only web links are stored or pushed; no comma or semicolon, which split ntfy actions.
export const webUrl = (u: string | null | undefined) => (u && /^https?:\/\/[^\s,;]+$/i.test(u) ? u : null);

// The thread a permalink belongs to: channel and thread_ts when it is a reply, a DM as a whole, else the message itself.
export function threadKey(url: string) {
  try {
    const u = new URL(url);
    const ts = u.searchParams.get('thread_ts');
    const parts = u.pathname.split('/');
    const channel = parts[parts.indexOf('archives') + 1] ?? '';
    const last = parts[parts.length - 1] ?? '';
    const m = /^p(\d{10})(\d{6})$/.exec(last);
    if (!ts && channel.startsWith('D')) return channel;
    return `${channel}/${ts ?? (m ? `${m[1]}.${m[2]}` : last)}`;
  } catch {
    return url;
  }
}

// One task per thread, so a waiting DM, a brief bullet and a scan of the same thread update one row.
export const askId = (url: string) => `slack:${hashId(threadKey(url))}`;
// Asks saved before ids came from the thread were keyed on the message permalink.
const legacyAskId = (url: string) => `slack:${hashId(url)}`;

// Up to 3 suggestions as JSON; a lone draft becomes the one suggestion.
export function solutionsJson(draft?: string | null, list?: Solution[] | null) {
  const out = (list ?? [])
    .map((s) => ({ label: s.label.trim(), draft: s.draft.trim() }))
    .filter((s) => s.label && s.draft)
    .slice(0, 3);
  if (!out.length && draft?.trim()) out.push({ label: 'Reply', draft: draft.trim() });
  return out.length ? JSON.stringify(out) : null;
}
// The task group of a Slack chat: the channel's name, or Direct messages for a DM.
export const slackGroup = (chat: string) => (/^dm$/i.test(chat.trim()) ? 'Direct messages' : chat.trim());
// My own promises keep the id of their source with this prefix, so the apps label them "You said".
export const saidId = (id: string) => `said:${id}`;

// Suggestions of one source nobody reviewed within a week are dismissed, but not tasks rollover sent back for review; their ids stay, so the same message is not added again.
export function expireSuggested(db: Database, source: 'slack' | 'gmail', now: number): Change[] {
  const rows = db
    .prepare(
      "SELECT id FROM items WHERE profile = ? AND deleted = 0 AND status = 'suggested' AND COALESCE(rolls, 0) = 0 AND source = ? AND updated_at < ?",
    )
    .all(PROFILE, source, now - 7 * DAY) as { id: string }[];
  return rows.map((r) => ({
    table: 'items',
    id: r.id,
    profile: PROFILE,
    updated_at: now,
    fields: { status: 'dismissed' },
  }));
}

// A DM still waiting on me after 3 days without a new message was settled elsewhere (a reaction, a call, another chat); a scan never rereads it.
export function expireWaiting(db: Database, now: number): Change[] {
  const rows = db
    .prepare("SELECT id FROM chats WHERE profile = ? AND deleted = 0 AND kind = 'dm' AND waiting = 1 AND last_at < ?")
    .all(PROFILE, now - 3 * DAY) as { id: string }[];
  return rows.map((r) => ({ table: 'chats', id: r.id, profile: PROFILE, updated_at: now, fields: { waiting: 0 } }));
}

const MAX_STEPS = 4;
// The text of a new ask: the quote, then the scan's steps as checklist lines.
export function buildAskText(quote: string, steps: { text: string; done: boolean }[] = []) {
  const lines = steps
    .map((s) => ({ done: s.done, text: s.text.replace(/\n/g, ' ').trim() }))
    .filter((s) => s.text)
    .slice(0, MAX_STEPS)
    .map((s) => `- [${s.done ? 'x' : ' '}] ${s.text}`);
  return [quote.trim(), lines.join('\n')].filter(Boolean).join('\n\n');
}

type Asked = ScanResult['asks'][number] & { id: string };
type Has = { get(...args: [string, string]): unknown };

// A chat with nothing new keeps its running summary; one without an id is dropped.
function chatChanges(r: ScanResult, now: number): Change[] {
  return r.chats
    .filter((c) => c.new_messages !== 0 && c.id.trim())
    .map((c) => ({
      table: 'chats',
      id: c.id,
      profile: PROFILE,
      updated_at: now,
      fields: {
        name: c.name,
        kind: c.kind,
        url: webUrl(c.url),
        summary: c.summary.trim(),
        last_at: now,
        waiting: c.kind === 'dm' ? (c.waiting ? 1 : 0) : null,
      },
    }));
}

// Asks not saved, answered or replied to yet become open tasks with their reply suggestions; the urgent ones are listed apart.
function askChanges(
  db: Database,
  r: ScanResult,
  seen: ReturnType<typeof seenItems>,
  has: Has,
  changes: Change[],
  now: number,
) {
  const urgent: Asked[] = [];
  const newAsks: Asked[] = [];
  // A DM where I sent the last message has nothing waiting on me.
  const replied = (a: ScanResult['asks'][number]) =>
    a.chat === 'DM' &&
    r.chats.some(
      (c) => c.kind === 'dm' && c.waiting === false && c.name.trim().toLowerCase() === a.from.trim().toLowerCase(),
    );
  const answeredIds = new Set(r.answered.map(askId));
  for (const a of r.asks) {
    const id = askId(a.url);
    const people = `${a.from} · ${a.chat}`;
    if (
      answeredIds.has(id) ||
      a.answered_by_other ||
      has.get(PROFILE, id) ||
      changes.some((c) => c.id === id) ||
      seen.known(id, a.title, people) ||
      replied(a)
    )
      continue;
    seen.add(id, a.title, people);
    changes.push({
      table: 'items',
      id,
      profile: PROFILE,
      updated_at: now,
      fields: {
        title: a.title.trim(),
        text: buildAskText(a.quote, a.steps),
        source: 'slack',
        source_url: webUrl(a.url),
        people,
        at: null,
        status: 'open',
        draft: a.draft?.trim() || a.solutions?.[0]?.draft.trim() || null,
        solutions: solutionsJson(a.draft, a.solutions),
        group_name: slackGroup(a.chat),
        tags: askTags(db, a),
      },
    });
    newAsks.push({ ...a, id });
    if (a.urgent) urgent.push({ ...a, id });
  }
  return { urgent, newAsks };
}

// A DM still waiting on me becomes an open task for the whole DM, unless an ask from it already is one.
function waitingChanges(r: ScanResult, has: Has, changes: Change[], now: number) {
  for (const c of r.chats) {
    const url = c.kind === 'dm' && c.waiting ? webUrl(c.url) : null;
    const id = url && askId(url);
    if (!url || !id || has.get(PROFILE, id) || changes.some((x) => x.id === id)) continue;
    const name = c.name.trim();
    changes.push({
      table: 'items',
      id,
      profile: PROFILE,
      updated_at: now,
      fields: {
        title: `Reply to ${name}`,
        text: c.summary.trim(),
        source: 'slack',
        source_url: url,
        people: `${name} · DM`,
        at: null,
        status: 'open',
        group_name: slackGroup('DM'),
      },
    });
  }
}

// The task group of a Slack link: Direct messages for a DM, else the name of the chat it is in.
export function urlGroup(db: Database, url: string) {
  const channel = threadKey(url).split('/')[0] ?? '';
  if (channel.startsWith('D')) return slackGroup('DM');
  const chat = db
    .prepare("SELECT name FROM chats WHERE profile = ? AND deleted = 0 AND url LIKE ? ESCAPE '\\' LIMIT 1")
    .get(PROFILE, `%/archives/${channel.replace(/[\\%_]/g, '\\$&')}/%`) as { name: string } | null;
  return chat?.name.trim() || 'Slack';
}

const LINKED = /^\[([^\]]+)\]\(([^()\s]+)\)\s*:?\s*(.*)$/;
// A bullet that starts with a web link: the link text, the link and the first sentence after it.
function linkedBullet(body: string) {
  const m = LINKED.exec(body);
  const url = m ? webUrl(m[2]) : null;
  if (!m || !url) return null;
  return { title: (m[1] ?? '').trim(), url, why: (m[3] ?? '').trim().split(/(?<=[.!?])\s/)[0] ?? '' };
}

// Linked top-level bullets under the brief's Needs you heading.
export function needsYouBullets(text: string) {
  const out: NonNullable<ReturnType<typeof linkedBullet>>[] = [];
  let inside = false;
  for (const line of text.split('\n')) {
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (!bullet) {
      if (line.trim() && !/^\s/.test(line)) inside = /needs you/i.test(line);
      continue;
    }
    const b = inside ? linkedBullet(bullet[1] ?? '') : null;
    if (b) out.push(b);
  }
  return out;
}

// Needs you bullets of a brief become open tasks of their thread, unless the thread already has one.
export function briefTaskChanges(db: Database, text: string, now: number): Change[] {
  const has = db.prepare('SELECT 1 FROM items WHERE profile = ? AND id = ?');
  const changes: Change[] = [];
  for (const b of needsYouBullets(text)) {
    const id = askId(b.url);
    if (!b.title || has.get(PROFILE, id) || changes.some((c) => c.id === id)) continue;
    changes.push({
      table: 'items',
      id,
      profile: PROFILE,
      updated_at: now,
      fields: {
        title: b.title,
        text: b.why,
        source: 'slack',
        source_url: b.url,
        at: null,
        status: 'open',
        group_name: urlGroup(db, b.url),
      },
    });
  }
  return changes;
}

function saidChanges(r: ScanResult, seen: ReturnType<typeof seenItems>, has: Has, changes: Change[], now: number) {
  let said = 0;
  for (const p of r.said ?? []) {
    // A promise without a usable permalink is told apart by its sentence.
    const id = saidId(askId(webUrl(p.url) ?? `${p.url}\n${p.quote.trim()}`));
    const people = `${p.to} · ${p.chat}`;
    if (has.get(PROFILE, id) || changes.some((c) => c.id === id) || seen.known(id, p.title, people)) continue;
    seen.add(id, p.title, people);
    changes.push({
      table: 'items',
      id,
      profile: PROFILE,
      updated_at: now,
      fields: {
        title: p.title.trim(),
        text: p.quote.trim(),
        source: 'slack',
        source_url: webUrl(p.url),
        people,
        at: parseWhen(p.due),
        status: 'open',
      },
    });
    said++;
  }
  return said;
}

// Closes asks answered in Slack and the asks of a DM I replied in; what I promised in the reply comes back as a You said task.
function closeAnswered(db: Database, r: ScanResult, changes: Change[], now: number) {
  const row = closableRow(db);
  const close = (c: Change | null) => c && !changes.some((x) => x.id === c.id) && changes.push(c);
  for (const url of r.answered)
    for (const id of new Set([askId(url), legacyAskId(url)]))
      close(
        autoClose(row(PROFILE, id), ['suggested', 'unassigned', 'open'], 'Answered in Slack', webUrl(url) ?? url, now),
      );
  const repliedDms = new Map(
    r.chats
      .filter((c) => c.kind === 'dm' && c.waiting === false)
      .map((c) => [`${c.name.trim()} · DM`.toLowerCase(), webUrl(c.url) ?? '']),
  );
  if (repliedDms.size) {
    const stored = db
      .prepare(
        "SELECT id, profile, status, text, tags, field_times, people FROM items WHERE profile = ? AND source = 'slack' AND status IN ('suggested', 'open') AND deleted = 0 AND COALESCE(rolls, 0) = 0 AND id NOT LIKE 'said:%'",
      )
      .all(PROFILE) as (Closable & { people: string | null })[];
    for (const o of stored) {
      const dm = repliedDms.get((o.people ?? '').trim().toLowerCase());
      if (dm !== undefined) close(autoClose(o, ['suggested', 'open'], 'Replied in the DM', dm, now));
    }
  }
}

function closeFulfilled(db: Database, r: ScanResult, changes: Change[], now: number) {
  const row = closableRow(db);
  for (const url of r.fulfilled ?? []) {
    const c = autoClose(
      row(PROFILE, saidId(askId(webUrl(url) ?? url))),
      ['suggested', 'open'],
      'Done in Slack',
      webUrl(url) ?? url,
      now,
    );
    if (c && !changes.some((x) => x.id === c.id)) changes.push(c);
  }
}

// New details from Slack go at the end of the task's notes, once per message.
function noteChanges(db: Database, r: ScanResult, changes: Change[], now: number): Change[] {
  const task = db.prepare(
    "SELECT text FROM items WHERE profile = ? AND id = ? AND deleted = 0 AND status IN ('open', 'suggested')",
  );
  const texts = new Map<string, string>();
  for (const d of r.details ?? []) {
    const row = task.get(PROFILE, d.id) as { text: string | null } | null;
    if (!row) continue;
    const closing = changes.find((c) => c.id === d.id && typeof c.fields.text === 'string')?.fields.text as
      | string
      | undefined;
    const text = texts.get(d.id) ?? closing ?? row.text ?? '';
    if (text.includes(d.url)) continue;
    texts.set(d.id, `${text ? `${text}\n\n` : ''}${d.from} on Slack: ${d.note.trim()} ${d.url}`);
  }
  return [...texts].map(([id, text]) => ({ table: 'items', id, profile: PROFILE, updated_at: now, fields: { text } }));
}

const IGNORED_ID = 'slack-ignored';
const IGNORED_MAX = 50;
type IgnoredEntry = z.infer<typeof Ignored> & { at: number };

export function ignoredOf(db: Database): IgnoredEntry[] {
  const row = db
    .prepare('SELECT rows FROM briefs WHERE profile = ? AND id = ? AND deleted = 0')
    .get(PROFILE, IGNORED_ID) as { rows: string | null } | null;
  try {
    const list = JSON.parse(row?.rows ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// Keeps what the scan ignored today, at most 50, in one brief row; an ask saved from the same message is not listed.
export function saveIgnored(
  db: Database,
  old: IgnoredEntry[],
  found: z.infer<typeof Ignored>[],
  has: Has,
  changes: Change[],
  now: number,
) {
  const day = ymd(now);
  const list = new Map(old.filter((e) => ymd(e.at) === day).map((e) => [e.url, e]));
  for (const e of found) {
    const url = webUrl(e.url);
    const from = e.from.trim();
    const gist = e.gist.trim();
    if (url && from && gist && !list.has(url)) list.set(url, { url, from, gist, at: now });
  }
  const asked = (url: string) => has.get(PROFILE, askId(url)) || changes.some((c) => c.id === askId(url));
  const keep = [...list.values()]
    .filter((e) => !asked(e.url))
    .sort((a, b) => a.at - b.at)
    .slice(-IGNORED_MAX);
  if (JSON.stringify(keep) !== JSON.stringify(old))
    applyChanges(db, [
      {
        table: 'briefs',
        id: IGNORED_ID,
        profile: PROFILE,
        updated_at: now,
        fields: { kind: 'slack-ignored', text: null, rows: JSON.stringify(keep), from_at: null, to_at: now },
      },
    ]);
}

// Saves one scan: chat summaries, asks and my promises as items to review, new details on tasks and channel decisions, and
// closes asks I have replied to. Returns how many chats had new messages and how many messages were read, how many asks and promises are new and which asks are urgent.
export function saveScan(db: Database, r: ScanResult, now = Date.now()) {
  const has = db.prepare('SELECT status FROM items WHERE profile = ? AND id = ?');
  const chats = chatChanges(r, now);
  const changes: Change[] = [
    ...expireSuggested(db, 'slack', now),
    ...expireWaiting(db, now).filter((w) => !chats.some((c) => c.id === w.id)),
    ...chats,
  ];
  const messages = chats.reduce((n, c) => n + (r.chats.find((x) => x.id === c.id)?.new_messages ?? 0), 0);
  const seen = seenItems(db, PROFILE, now);
  const { urgent, newAsks } = askChanges(db, r, seen, has, changes, now);
  waitingChanges(r, has, changes, now);
  const said = saidChanges(r, seen, has, changes, now);
  closeAnswered(db, r, changes, now);
  closeFulfilled(db, r, changes, now);
  changes.push(...noteChanges(db, r, changes, now));
  db.transaction(() => {
    applyChanges(db, changes);
    saveDecisions(db, r.decisions ?? [], now);
    if (r.ignored) saveIgnored(db, ignoredOf(db), r.ignored, has, changes, now);
  })();
  return { chats: chats.length, added: newAsks.length, urgent, said, messages, newAsks };
}

// Channel decisions with a web permalink are kept once per permalink for wiki updates, so a re-worded one is not looked at again; ones older than two weeks are dropped.
function saveDecisions(db: Database, list: z.infer<typeof Decided>[], now: number) {
  db.prepare('DELETE FROM slack_decisions WHERE at < ?').run(now - 14 * DAY);
  const seen = db.prepare('SELECT 1 FROM slack_decisions WHERE profile = ? AND url = ?');
  const add = db.prepare(
    'INSERT OR IGNORE INTO slack_decisions (profile, id, text, channel, url, at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const d of list) {
    const url = webUrl(d.url);
    const text = d.text.trim();
    const name = d.channel.trim().replace(/^#/, '');
    if (!url || !text || !name || seen.get(PROFILE, url)) continue;
    add.run(
      PROFILE,
      hashId(`${url}\n${text.toLowerCase()}`),
      text,
      `#${name}`,
      url,
      Math.min(parseWhen(d.time) ?? now, now),
    );
  }
}

// Skip pressed on a push or in the app: the ask closes with no reply and its draft is dropped.
export function skipAsk(db: Database, id: string, reason = '', now = Date.now()) {
  const row = db
    .prepare("SELECT draft FROM items WHERE profile = ? AND id = ? AND source = 'slack' AND deleted = 0")
    .get(PROFILE, id) as { draft: string | null } | null;
  if (!row) return false;
  applyChanges(db, [
    { table: 'items', id, profile: PROFILE, updated_at: now, fields: { status: 'done', draft: null } },
  ]);
  db.prepare(
    "UPDATE replies SET status = 'skipped', why = 'skipped', draft_text = ?, skip_reason = ? WHERE profile = ? AND id = ? AND status IN ('held', 'error')",
  ).run(row.draft?.trim() || null, reason.trim() || null, PROFILE, id);
  return true;
}

// One-time: Slack asks saved as open undated tasks before asks became suggestions move to Needs you; hand-made tasks, promises and dated rows stay.
export function suggestOpenAsks(db: Database, now = Date.now()) {
  if (getMeta(db, 'asks-suggested')) return;
  const rows = db
    .prepare(
      "SELECT id FROM items WHERE profile = ? AND deleted = 0 AND source = 'slack' AND id LIKE 'slack:%' AND at IS NULL AND status = 'open'",
    )
    .all(PROFILE) as { id: string }[];
  db.transaction(() => {
    applyChanges(
      db,
      rows.map(
        (r): Change => ({
          table: 'items',
          id: r.id,
          profile: PROFILE,
          updated_at: now,
          fields: { status: 'suggested' },
        }),
      ),
    );
    setMeta(db, 'asks-suggested', String(now));
  })();
}

export function acceptAsk(db: Database, id: string, source: 'slack' | 'gmail' = 'slack', now = Date.now()) {
  const row = db
    .prepare('SELECT 1 FROM items WHERE profile = ? AND id = ? AND source = ? AND deleted = 0')
    .get(PROFILE, id, source);
  if (!row) return false;
  applyChanges(db, [{ table: 'items', id, profile: PROFILE, updated_at: now, fields: { status: 'open' } }]);
  return true;
}
