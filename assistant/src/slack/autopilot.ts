import type { Database } from 'bun:sqlite';
import path from 'node:path';
import { readJsonSync } from '../../../shared/node/json.js';
import { ownerName } from '../../../server/src/settings.js';
import { DB_DIR, getMeta, setMeta } from '../core/db.js';
import { slackConfig } from './run.js';
import { ANSWERED, CHANGED, postReply } from './post.js';
import { spendSummary } from '../core/claude.js';
import { scanCosts, scanHealth } from '../core/scan.js';
import { NEEDS_ME, PROFILE, threadKey, webUrl } from './slackSave.js';
import { liveClaims } from './draft.js';
import { applyChanges } from '../core/sync.js';
import { autoClose, closableRow, type Closable } from '../core/autoClose.js';
import { pushNtfy } from '../../../shared/node/ntfy.js';
import type { PushExtra } from '../../../shared/node/pushPayload.js';
import { ymd } from '../../../shared/util.js';
import { DAY, HOUR } from '../../../shared/time.js';
import type { AutopilotAway, AutopilotConfig } from '../../../shared/hub/types.js';

// Kept outside the repo in ~/.mekk/assistant/autopilot.json. enabled turns the assist mode on: every ask with a draft
// is pushed with a Send reply action. auto_send (beta, off) turns on the away window: inside it the hub answers tier A asks
// itself and sends one holding note per person; dry_run is a try: it logs what it would send instead of sending.
export type Away = Pick<AutopilotAway, 'from' | 'to'> & Partial<AutopilotAway>;
// A config as callers and tests pass it; autopilotConfig always returns every field.
export type AutopilotInput = Partial<Omit<AutopilotConfig, 'away'>> & { away?: Away };
type DraftModel = AutopilotConfig['model'];
export type Mode = 'off' | 'assist' | 'away';
const TIERS = ['answer', 'hold', 'escalate'] as const;
type Tier = (typeof TIERS)[number];
export type NewAsk = {
  id: string;
  url: string;
  from: string;
  chat: string;
  title: string;
  quote: string;
  urgent: boolean;
  draft?: string;
  tier?: Tier;
  confidence?: number;
  why?: string;
  answered_by_other?: boolean;
  claims?: string[];
  from_id?: string;
  external?: boolean;
};
type Reply = { status: string; who: string; mode: string; tier: string | null; sent_at: number | null };

const HOUR_CAP = 10;
const DAY_CAP = 40;
const HOLD_AGAIN = 3 * DAY;

const META = 'autopilot';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

// The settings live in the hub's meta table, set from the Jobs page; a autopilot.json next to the database seeds them once.
export function autopilotConfig(db: Database, file = path.join(DB_DIR, 'autopilot.json')): AutopilotConfig {
  const raw = getMeta(db, META);
  if (raw) {
    try {
      return clean(JSON.parse(raw) as Record<string, unknown>);
    } catch {
      // A broken saved value falls back to the seed file.
    }
  }
  const seed = readJsonSync<AutopilotInput | null>(file, null);
  return seed ? saveAutopilot(db, seed) : clean({});
}

function clean(c: Record<string, unknown>): AutopilotConfig {
  const away = (c.away ?? {}) as Record<string, unknown>;
  const from = str(away.from),
    to = str(away.to);
  return {
    enabled: c.enabled === true || c.enabled === 1,
    auto_send: c.auto_send === true || c.auto_send === 1,
    dry_run: c.dry_run !== false && c.dry_run !== 0,
    away: {
      from: DATE.test(from) ? from : '',
      to: DATE.test(to) ? to : '',
      backup: str(away.backup),
      note: str(away.note),
    },
    escalate: Array.isArray(c.escalate)
      ? c.escalate.map(str).filter(Boolean)
      : typeof c.escalate === 'string'
        ? c.escalate
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [],
    manager: str(c.manager),
    model: c.model === 'opus' ? 'opus' : 'sonnet',
    dms: c.dms !== false && c.dms !== 0,
    ...(Array.isArray(c.channels) ? { channels: c.channels.map(str).filter(Boolean) } : {}),
    min_confidence:
      typeof c.min_confidence === 'number' && c.min_confidence >= 0 && c.min_confidence <= 1 ? c.min_confidence : 0.8,
    since: typeof c.since === 'number' ? c.since : 0,
  };
}

const daysOf = (c: AutopilotInput) => `${c.away?.from ?? ''}..${c.away?.to ?? ''}`;

// What makes one try, or one time of real replies: turning it off, the other kind or other days start a new one.
const roundOf = (c: AutopilotInput) => [c.enabled, c.auto_send, c.dry_run, daysOf(c)].join();

function savedConfig(db: Database) {
  try {
    return clean(JSON.parse(getMeta(db, META) ?? '{}') as Record<string, unknown>);
  } catch {
    return clean({});
  }
}

export function saveAutopilot(db: Database, c: Record<string, unknown>, now = Date.now()): AutopilotConfig {
  const before = savedConfig(db);
  const next = clean(c);
  const config = { ...next, since: roundOf(next) === roundOf(before) ? before.since : now };
  setMeta(db, META, JSON.stringify(config));
  return config;
}

export type Logged = {
  id: string;
  who: string | null;
  chat: string | null;
  tier: string | null;
  confidence: number | null;
  status: string;
  text: string | null;
  url: string | null;
  at: number;
  why: string | null;
};

export function autopilotState(db: Database, now = Date.now()) {
  const config = autopilotConfig(db);
  const slack = slackConfig();
  const watched = slack?.channels ?? [];
  const replies = db
    .prepare(
      'SELECT id, who, chat, tier, confidence, status, text, url, why, COALESCE(sent_at, at) AS at FROM replies WHERE profile = ? ORDER BY COALESCE(sent_at, at) DESC LIMIT 15',
    )
    .all(PROFILE) as Logged[];
  const trying = new Set(failedReplies(db, config, now).flatMap((f) => (f.tries < MAX_TRIES ? [f.id] : [])));
  const texts = config.away?.to ? { hold: holdNote(config.away), marker: marker(config.away) } : null;
  return {
    config,
    mode: modeOf(config, now),
    watched,
    covered: coveredChannels(config, watched),
    push: slack?.push ?? { from: 8, to: 17 },
    texts,
    scan: scanHealth(db).find((h) => h.scan === 'slack') ?? null,
    cost: scanCosts(db)[0] ?? null,
    spend: spendSummary(db, now),
    // trying: it was not sent, and Mordin tries again.
    replies: replies.map((r) => ({ ...r, trying: trying.has(r.id) })),
  };
}

// Which new asks get a push: every one I have to answer; in away mode only urgent ones, escalations, which it never answers,
// and follow-ups. Send reply is on asks with a draft that do not need my decision (askPush).
export function toPush(mode: Mode, c: AutopilotInput, asks: NewAsk[], followups: string[] = []) {
  if (mode === 'away')
    return asks.filter(
      (a) =>
        a.urgent || a.tier === 'escalate' || escalated(c, a.from, a.from_id) || a.external || followups.includes(a.id),
    );
  return asks.filter((a) => a.urgent || !a.answered_by_other);
}

export function modeOf(c: AutopilotInput, now = Date.now()): Mode {
  if (!c.enabled) return 'off';
  const a = c.away;
  if (c.auto_send && a?.from && a?.to) {
    const d = ymd(now);
    if (d >= a.from && d <= a.to) return 'away';
  }
  return 'assist';
}

// The model for the scan and its drafts: the configured one in away mode, Sonnet otherwise.
export const scanModel = (c: AutopilotInput, now = Date.now()): DraftModel =>
  modeOf(c, now) === 'away' && c.model === 'opus' ? 'opus' : 'sonnet';

export function awayStart(c: AutopilotInput, now = Date.now()) {
  return modeOf(c, now) === 'away' && c.away?.from ? new Date(`${c.away.from}T00:00:00`).getTime() : 0;
}

const pretty = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

export const marker = (a: Away, owner = ownerName()) =>
  `(auto-reply from ${owner}'s assistant: away until ${pretty(a.to)}${a.backup ? `, ${a.backup} covers meanwhile` : ''})`;

export const holdNote = (a: Away, owner = ownerName()) =>
  `Hi, this is an auto-reply: ${owner} is away until ${pretty(a.to)} and will see this on return.${a.backup ? ` ${a.backup} covers meanwhile.` : ''}${a.note ? ` ${a.note}` : ''}`;

// What the scan prompt adds while I am away, so drafts stay factual and name the backup.
export function awayLines(c: AutopilotInput, now = Date.now()) {
  if (modeOf(c, now) !== 'away' || !c.away) return [];
  return [
    `I am away until ${c.away.to}${c.away.backup ? `; ${c.away.backup} covers for me` : ''}. A draft of tier answer must state only what the thread or ask_context says, with no promise of any action of mine.`,
  ];
}

const USER_ID = /^[UW][A-Z0-9]{6,}$/;

// A never-answer entry matches a Slack user id exactly, or a name as whole words in who asked. The manager is always on the list.
export function escalated(c: AutopilotInput, from: string, fromId?: string) {
  const who = from.toLowerCase();
  return [...(c.escalate ?? []), c.manager ?? ''].some((entry) => {
    const n = entry.trim();
    if (!n) return false;
    if (USER_ID.test(n)) return n === fromId;
    return new RegExp(`(^|[^a-z0-9])${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(who);
  });
}

// Who the scan must never answer, for the prompt: the manager and the never-answer list.
export function escalateLines(c: AutopilotInput) {
  const names = [...(c.manager ? [`${c.manager} (my manager)`] : []), ...(c.escalate ?? []).filter((n) => n.trim())];
  return names.length ? [`Asks from ${names.join(', ')} are tier escalate, whatever they ask.`] : [];
}

const coveredChannels = (c: AutopilotInput, watched: string[]) =>
  c.channels ?? watched.filter((n) => !/^te?mp[-_]/.test(n));

export function channelAllowed(c: AutopilotInput, watched: string[], chat: string) {
  if (chat === 'DM') return c.dms !== false;
  return coveredChannels(c, watched).includes(chat.replace(/^#/, ''));
}

const reply = (db: Database, id: string) =>
  db
    .prepare('SELECT status, who, mode, tier, sent_at FROM replies WHERE profile = ? AND id = ?')
    .get(PROFILE, id) as Reply | null;

function recordAsks(db: Database, asks: NewAsk[], mode: Mode, now: number) {
  const add = db.prepare(
    'INSERT OR IGNORE INTO replies (profile, id, who, chat, tier, confidence, why, mode, status, at, claims, thread) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const a of asks)
    add.run(
      PROFILE,
      a.id,
      a.from,
      a.chat,
      a.tier ?? null,
      a.confidence ?? null,
      a.why ?? null,
      mode,
      'held',
      now,
      a.claims?.length ? JSON.stringify(a.claims) : null,
      threadKey(a.url),
    );
}

// What counts as an earlier reply: one that was sent, and during a try also what that try wrote. Takes trySince.
const COUNTS = "(status = 'sent' OR (status = 'dry' AND sent_at >= ?))";
const REAL: AutopilotInput = { dry_run: false };
const trySince = (c: AutopilotInput) => (c.dry_run === false ? Number.MAX_SAFE_INTEGER : (c.since ?? 0));

const threadReplied = (db: Database, c: AutopilotInput, a: { id: string; url: string }) =>
  !!db
    .prepare(`SELECT 1 FROM replies WHERE profile = ? AND id != ? AND thread = ? AND ${COUNTS}`)
    .get(PROFILE, a.id, threadKey(a.url), trySince(c));

const sentCount = (db: Database, c: AutopilotInput, since: number) =>
  (
    db
      .prepare(`SELECT COUNT(*) AS n FROM replies WHERE profile = ? AND ${COUNTS} AND sent_at > ?`)
      .get(PROFILE, trySince(c), since) as { n: number }
  ).n;

export const replyHistory = (db: Database, who: string) => {
  if (!who.trim()) return [];
  return (
    db
      .prepare(
        "SELECT text, COALESCE(sent_at, at) AS at FROM replies WHERE profile = ? AND status = 'sent' AND lower(who) = lower(?) AND text IS NOT NULL ORDER BY COALESCE(sent_at, at) DESC LIMIT 3",
      )
      .all(PROFILE, who) as { text: string; at: number }[]
  ).map((r) => {
    const line = (r.text.split('\n').find((l) => l.trim()) ?? '').trim();
    return { at: r.at, line: line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line };
  });
};

export const underCaps = (db: Database, now: number, c = REAL) =>
  sentCount(db, c, now - HOUR) < HOUR_CAP && sentCount(db, c, now - DAY) < DAY_CAP;

export const holdDue = (db: Database, who: string, now: number, c = REAL) =>
  !db
    .prepare(
      `SELECT 1 FROM replies WHERE profile = ? AND ${COUNTS} AND tier = 'hold' AND lower(who) = lower(?) AND sent_at > ?`,
    )
    .get(PROFILE, trySince(c), who, now - HOLD_AGAIN);

type Sent = { status: 'sent' | 'dry' | 'answered' | 'changed'; url: string | null };

export async function sendReply(
  db: Database,
  c: AutopilotInput,
  ask: { id: string; url: string; from: string; chat: string },
  tier: Tier,
  text: string,
  now: number,
  post = postReply,
  pressed = false,
): Promise<Sent> {
  const dry = c.dry_run !== false;
  // A Send I pressed is mine, also while I am away.
  const mode = pressed ? 'assist' : modeOf(c, now);
  let url: string | null = null;
  // The row exists before the post, so a failed post is kept for the retry and the digest.
  db.prepare(
    'INSERT OR IGNORE INTO replies (profile, id, who, chat, mode, status, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(PROFILE, ask.id, ask.from, ask.chat, mode, 'held', now);
  try {
    const r = dry ? null : await post(ask.url, text);
    if (r === ANSWERED) {
      db.prepare(
        "UPDATE replies SET status = 'skipped', tier = ?, why = 'someone else answered' WHERE profile = ? AND id = ?",
      ).run(tier, PROFILE, ask.id);
      return { status: 'answered', url: null };
    }
    // The ask is still open but the draft no longer fits: the held row says so, and the ask stays on the card.
    if (r === CHANGED) {
      db.prepare(
        "UPDATE replies SET status = 'held', tier = ?, why = 'thread changed since draft' WHERE profile = ? AND id = ?",
      ).run(tier, PROFILE, ask.id);
      return { status: 'changed', url: null };
    }
    url = r ? webUrl(r) : null;
  } catch (err) {
    db.prepare(
      "UPDATE replies SET status = 'error', mode = ?, days = ?, text = ?, why = ?, tries = COALESCE(tries, 0) + 1 WHERE profile = ? AND id = ?",
    ).run(mode, daysOf(c), text, String(err), PROFILE, ask.id);
    throw err;
  }
  const status = dry ? 'dry' : 'sent';
  db.prepare(
    'UPDATE replies SET status = ?, tier = ?, text = ?, url = ?, sent_at = ?, why = NULL, tries = NULL WHERE profile = ? AND id = ?',
  ).run(status, tier, text, url, now, PROFILE, ask.id);
  noteReply(db, ask, { tier, text, url, dry, pressed }, now);
  return { status, url };
}

function noteReply(
  db: Database,
  ask: { id: string; url: string },
  sent: { tier: Tier; text: string; url: string | null; dry: boolean; pressed: boolean },
  now: number,
) {
  const { tier, text, url, dry, pressed } = sent;
  const row = db
    .prepare(
      'SELECT id, profile, status, text, tags, field_times, updated_at FROM items WHERE profile = ? AND id = ? AND deleted = 0',
    )
    .get(PROFILE, ask.id) as (Closable & { updated_at: number }) | null;
  if (!row) return;
  // The ask may have been saved this same millisecond, and a same-time edit loses.
  const at = Math.max(now, row.updated_at + 1);
  const note = `${dry ? 'Autopilot would reply' : 'Autopilot replied'}${url ? ` ${url}` : ''}: ${text}`;
  const fields: Record<string, string | null> = { text: `${row.text ? `${row.text}\n\n` : ''}${note}` };
  const close = tier === 'answer' && !dry;
  const auto =
    close && !pressed
      ? autoClose(
          { ...row, text: fields.text },
          ['suggested', 'unassigned', 'open'],
          'Autopilot replied',
          url ?? ask.url,
          at,
        )
      : null;
  if (close && pressed) fields.status = 'done';
  applyChanges(db, [auto ?? { table: 'items', id: ask.id, profile: PROFILE, updated_at: at, fields }]);
}

// followups: asks it did not answer that I must see, pushed in away mode: a second ask in a thread or within 3 days of a holding note.
type Outcome = { answered: string[]; held: string[]; skipped: string[]; followups: string[] };

export const MAX_TRIES = 3;
type Failed = {
  id: string;
  who: string;
  chat: string;
  tier: Tier;
  text: string;
  tries: number;
  url: string | null;
  title: string | null;
  why: string | null;
  mode: Mode;
};

// Failed replies that may still go out, for asks that are open: my own Sends, and the away ones only during the same days
// away. A try leaves those alone.
export function failedReplies(db: Database, c: AutopilotInput, now: number) {
  const mode = modeOf(c, now);
  if (mode === 'off') return [];
  return db
    .prepare(
      "SELECT r.id, r.who, r.chat, r.tier, r.text, r.mode, COALESCE(r.tries, 0) AS tries, r.why, i.source_url AS url, i.title FROM replies r JOIN items i ON i.profile = r.profile AND i.id = r.id AND i.deleted = 0 AND i.status IN ('suggested', 'open') WHERE r.profile = ? AND r.status = 'error' AND r.text IS NOT NULL AND COALESCE(r.tries, 0) <= ? AND (r.mode = 'assist' OR (r.mode = 'away' AND r.days = ?))",
    )
    .all(PROFILE, MAX_TRIES, mode === 'away' && c.dry_run === false ? daysOf(c) : null) as Failed[];
}

// Leave it out: a failed reply is not tried again, and the ask stays mine to answer.
export const leaveOut = (db: Database, id: string) =>
  db
    .prepare(
      "UPDATE replies SET status = 'skipped', why = 'left out' WHERE profile = ? AND id = ? AND status = 'error'",
    )
    .run(PROFILE, id).changes > 0;

export const replyExtra = (kind: PushExtra['kind'], id: string): PushExtra => ({
  kind,
  target: { type: 'task', id, profile: PROFILE },
});

async function giveUp(db: Database, f: Failed, title: string, push: typeof pushNtfy) {
  const body = `${f.who}: ${title}. ${f.why ?? ''}`.trim();
  if (await push('Reply failed 3 times', f.chat, body, f.url ?? '', '', replyExtra('failed', f.id)))
    db.prepare('UPDATE replies SET tries = ? WHERE profile = ? AND id = ?').run(MAX_TRIES + 1, PROFILE, f.id);
}

// The settings as they are now: read again before every reply, so a stop holds back the next one.
type ReadConfig = () => AutopilotInput;

async function retryOne(db: Database, c: AutopilotInput, f: Failed, now: number, post: typeof postReply) {
  if (!f.url || !underCaps(db, now)) return false;
  const ask = { id: f.id, url: f.url, from: f.who, chat: f.chat };
  try {
    const real = { ...c, dry_run: false };
    const r = await sendReply(db, real, ask, f.tier ?? 'hold', f.text, now, post, f.mode === 'assist');
    return r.status === 'sent';
  } catch (err) {
    console.error(`autopilot retry: ${f.title ?? f.id}:`, err);
    return false;
  }
}

async function retryFailed(db: Database, read: ReadConfig, now: number, post = postReply, push = pushNtfy) {
  const out = { answered: [] as string[], held: [] as string[] };
  for (const f of failedReplies(db, read(), now)) {
    const c = read();
    if (!failedReplies(db, c, now).some((x) => x.id === f.id)) continue;
    const title = f.title ?? f.id;
    if (f.tries >= MAX_TRIES) await giveUp(db, f, title, push);
    else if (await retryOne(db, c, f, now, post))
      (f.mode === 'assist' || f.tier === 'answer' ? out.answered : out.held).push(title);
  }
  return out;
}

// Away mode after a scan: answers tier A asks that have a sure draft, sends one holding note per person for the rest, and
// never replies to an urgent ask, an escalated person or outside the allowed channels. Returns what it did for the log.
export async function afterScan(
  db: Database,
  read: ReadConfig,
  watched: string[],
  asks: NewAsk[],
  now = Date.now(),
  post = postReply,
  push = pushNtfy,
): Promise<Outcome> {
  const out: Outcome = { answered: [], held: [], skipped: [], followups: [] };
  const mode = modeOf(read(), now);
  if (mode === 'off') return out;
  recordAsks(db, asks, mode, now);
  const again = await retryFailed(db, read, now, post, push);
  out.answered.push(...again.answered);
  out.held.push(...again.held);
  for (const a of asks) {
    const c = read();
    if (modeOf(c, now) !== 'away' || !c.away) break;
    const tier = awayCandidate(db, c, watched, a, now, out);
    if (tier === null) continue;
    try {
      await awayReply(db, c, c.away, a, tier, now, post, out);
    } catch (err) {
      console.error(`autopilot: ${a.title}:`, err);
      out.skipped.push(a.title);
    }
  }
  return out;
}

function awayCandidate(db: Database, c: AutopilotInput, watched: string[], a: NewAsk, now: number, out: Outcome) {
  const prev = reply(db, a.id);
  const pastTry = prev?.status === 'dry' && (prev.sent_at ?? 0) < trySince(c);
  if (prev && prev.status !== 'held' && !pastTry) return null;
  if (a.urgent) {
    db.prepare("UPDATE replies SET status = 'held', why = 'urgent' WHERE profile = ? AND id = ?").run(PROFILE, a.id);
    out.skipped.push(a.title);
    return null;
  }
  if (threadReplied(db, c, a)) {
    skipFollowup(db, a, 'follow-up in a thread it already answered', out);
    return null;
  }
  const tier = awayTier(db, c, a);
  if (a.answered_by_other || tier === 'escalate' || !channelAllowed(c, watched, a.chat) || !underCaps(db, now, c)) {
    out.skipped.push(a.title);
    return null;
  }
  return tier;
}

// Skips an ask I must see myself: it goes on the followups pushed in away mode.
function skipFollowup(db: Database, a: NewAsk, why: string, out: Outcome) {
  db.prepare("UPDATE replies SET status = 'skipped', why = ? WHERE profile = ? AND id = ?").run(why, PROFILE, a.id);
  out.followups.push(a.id);
  out.skipped.push(a.title);
}

// The tier an away reply gets: escalate for escalated or outside people; a tier answer must rest on a claim that is still
// live, and without one it is a hold.
function awayTier(db: Database, c: AutopilotInput, a: NewAsk): Tier {
  if (escalated(c, a.from, a.from_id) || a.external) return 'escalate';
  if (a.tier === 'answer' && !liveClaims(db, a.claims ?? []).length) return 'hold';
  return a.tier ?? 'hold';
}

async function awayReply(
  db: Database,
  c: AutopilotInput,
  away: Away,
  a: NewAsk,
  tier: Tier,
  now: number,
  post: typeof postReply,
  out: Outcome,
) {
  const sent = (r: Sent) => r.status === 'sent' || r.status === 'dry';
  if (tier === 'answer' && a.draft && (a.confidence ?? 0) >= (c.min_confidence ?? 0.8)) {
    const r = await sendReply(db, c, a, 'answer', `${marker(away)} ${a.draft}`, now, post);
    (sent(r) ? out.answered : out.skipped).push(a.title);
  } else if (holdDue(db, a.from, now, c)) {
    const r = await sendReply(db, c, a, 'hold', holdNote(away), now, post);
    (sent(r) ? out.held : out.skipped).push(a.title);
  } else skipFollowup(db, a, 'second ask within 3 days of a holding note', out);
}

// Send reply pressed on a push, or on the ask: posts the draft as my own reply (no marker) and closes the ask. I pressed
// Send, so it posts even in a dry run. text is the draft as edited on the phone, which may not have synced yet.
// edited says I changed the draft before sending, for the sent-unchanged measure.
export async function replyNow(
  db: Database,
  c: AutopilotInput,
  id: string,
  now = Date.now(),
  post = postReply,
  edited = false,
  text?: string,
) {
  const row = db
    .prepare(
      "SELECT id, source_url, people, draft, tags, updated_at FROM items WHERE profile = ? AND id = ? AND deleted = 0 AND source = 'slack' AND status IN ('suggested', 'open')",
    )
    .get(PROFILE, id) as {
    id: string;
    source_url: string | null;
    people: string | null;
    draft: string | null;
    tags: string | null;
    updated_at: number;
  } | null;
  const held = reply(db, id);
  if (held?.status === 'sent') return { status: 'sent' as const, url: null };
  const draft = (text ?? row?.draft ?? '').trim();
  if (!row || !draft || !row.source_url) return null;
  const [from = '', chat = 'DM'] = (row.people ?? '').split(' · ');
  // The scan's tier stays on the row, so the sent-unchanged measure can tell answers from holding notes.
  const tier =
    TIERS.find((t) => t === held?.tier) ?? ((row.tags ?? '').split(' ').includes(NEEDS_ME) ? 'hold' : 'answer');
  const r = await sendReply(
    db,
    { ...c, dry_run: false },
    { id, url: row.source_url, from, chat },
    tier,
    draft,
    now,
    post,
    true,
  );
  if (edited) noteEdit(db, id, row.draft, draft);
  closeReplied(db, id, r, row.source_url, Math.max(now, row.updated_at + 1), text !== undefined ? draft : undefined);
  return r;
}

function noteEdit(db: Database, id: string, scanDraft: string | null, draft: string) {
  db.prepare('UPDATE replies SET edited = 1 WHERE profile = ? AND id = ?').run(PROFILE, id);
  if (scanDraft && scanDraft.trim() !== draft)
    db.prepare('UPDATE replies SET draft_text = ? WHERE profile = ? AND id = ? AND draft_text IS NULL').run(
      scanDraft,
      PROFILE,
      id,
    );
}

function closeReplied(db: Database, id: string, r: Sent, link: string, at: number, draft: string | undefined) {
  if (r.status === 'sent')
    applyChanges(db, [
      {
        table: 'items',
        id,
        profile: PROFILE,
        updated_at: at,
        fields: { status: 'done', ...(draft !== undefined ? { draft } : {}) },
      },
    ]);
  if (r.status === 'answered') {
    const c = autoClose(closableRow(db)(PROFILE, id), ['suggested', 'open'], 'Answered in Slack', link, at);
    if (c) applyChanges(db, [draft !== undefined ? { ...c, fields: { ...c.fields, draft } } : c]);
  }
}
