import { dayStart } from '../../../shared/time.js';
import type { Database } from 'bun:sqlite';
import { PROFILE } from './slackSave.js';
import { modeOf, type AutopilotInput } from './autopilot.js';
import { applyChanges } from '../core/sync.js';
import { pushNtfy } from '../../../shared/node/ntfy.js';
import { view } from '../../../shared/node/pushPayload.js';
import { ymd } from '../../../shared/util.js';

const DIGEST_HOUR = 17;

type DigestRow = {
  id: string;
  who: string | null;
  chat: string | null;
  why: string | null;
  url: string | null;
  source_url: string | null;
  edited?: number;
};

// One JSON object per reply for the Overview card, with the reason cut to 6 words and only where the user wants to know why.
function digestRows(groups: [string, string, DigestRow[]][]) {
  return JSON.stringify(
    groups.flatMap(([, outcome, list]) =>
      list.map((r) => ({
        id: r.id,
        who: r.who ?? '',
        chat: r.chat ?? '',
        outcome,
        reason: ['failed', 'skipped', 'escalated'].includes(outcome)
          ? (r.why ?? '').split(/\s+/).filter(Boolean).slice(0, 6).join(' ')
          : '',
        edited: outcome === 'sent' && !!r.edited,
        url: r.url ?? r.source_url ?? '',
      })),
    ),
  );
}

export async function awayDigest(db: Database, c: AutopilotInput, now = Date.now(), push = pushNtfy) {
  if (modeOf(c, now) !== 'away' || new Date(now).getHours() < DIGEST_HOUR) return null;
  const id = `away:${ymd(now)}`;
  if (db.prepare('SELECT 1 FROM briefs WHERE profile = ? AND id = ?').get(PROFILE, id)) return null;
  const from = dayStart(now);
  const rows = db
    .prepare(
      'SELECT r.id, r.who, r.chat, r.tier, r.status, r.url, r.why, i.title, i.source_url FROM replies r LEFT JOIN items i ON i.profile = r.profile AND i.id = r.id WHERE r.profile = ? AND COALESCE(r.sent_at, r.at) >= ? ORDER BY COALESCE(r.sent_at, r.at)',
    )
    .all(PROFILE, from) as {
    id: string;
    who: string | null;
    chat: string | null;
    tier: string | null;
    status: string;
    url: string | null;
    why: string | null;
    title: string | null;
    source_url: string | null;
  }[];
  // What a try wrote is never told as sent, and what was sent is no part of a try.
  const trying = c.dry_run !== false;
  const sent = (s: string) => s === (trying ? 'dry' : 'sent');
  const told = rows.filter((r) => r.status !== (trying ? 'sent' : 'dry'));
  const answered = told.filter((r) => sent(r.status) && r.tier === 'answer');
  const held = told.filter((r) => sent(r.status) && r.tier === 'hold');
  const left = told.filter((r) => !sent(r.status));
  const yours = (r: DigestRow & { tier: string | null; status: string }) =>
    r.tier === 'escalate' || r.status === 'held';
  const groups: [string, string, typeof rows][] = trying
    ? [
        ['would be answered', 'answered', answered],
        ['would hear you are away', 'held', held],
        ['left for you', 'escalated', left],
      ]
    : [
        ['answered', 'answered', answered],
        ['held with a note', 'held', held],
        ['escalated to you', 'escalated', left.filter(yours)],
        ['skipped or failed', 'skipped', left.filter((r) => !yours(r))],
      ];
  const text = trying ? `Nobody got a reply, ${ymd(now)}` : `Away day ${ymd(now)}`;
  applyChanges(db, [
    {
      table: 'briefs',
      id,
      profile: PROFILE,
      updated_at: now,
      fields: { kind: 'away', text, rows: digestRows(groups), from_at: from, to_at: now },
    },
  ]);
  await push(
    trying ? 'Nobody got a reply' : 'Away digest',
    '',
    groups.map(([title, , list]) => `${list.length} ${title}`).join(', '),
    '',
    '',
    { kind: 'finished', target: view('mordin') },
  );
  return text;
}

export async function dayDigest(db: Database, c: AutopilotInput, now = Date.now(), push = pushNtfy) {
  const d = new Date(now);
  if (modeOf(c, now) !== 'assist' || d.getHours() < DIGEST_HOUR || d.getDay() === 0 || d.getDay() === 6) return null;
  const id = `day:${ymd(now)}`;
  if (db.prepare('SELECT 1 FROM briefs WHERE profile = ? AND id = ?').get(PROFILE, id)) return null;
  const from = d.setHours(0, 0, 0, 0);
  const rows = db
    .prepare(
      'SELECT r.id, r.who, r.chat, r.status, r.url, r.why, COALESCE(r.edited, 0) AS edited, i.title, i.source_url, i.status AS item, i.draft, COALESCE(i.deleted, 0) AS gone FROM replies r LEFT JOIN items i ON i.profile = r.profile AND i.id = r.id WHERE r.profile = ? AND r.status != ? AND COALESCE(r.sent_at, r.at) >= ? ORDER BY COALESCE(r.sent_at, r.at)',
    )
    .all(PROFILE, 'dry', from) as {
    id: string;
    who: string | null;
    chat: string | null;
    status: string;
    url: string | null;
    why: string | null;
    edited: number;
    title: string | null;
    source_url: string | null;
    item: string | null;
    draft: string | null;
    gone: number;
  }[];
  if (!rows.length) return null;
  const open = (r: (typeof rows)[number]) => !r.gone && (r.item === 'suggested' || r.item === 'open');
  const sent = rows.filter((r) => r.status === 'sent');
  const groups: [string, string, typeof rows][] = [
    ['Sent', 'sent', sent],
    ['Failed', 'failed', rows.filter((r) => r.status === 'error')],
    ['Skipped', 'skipped', rows.filter((r) => r.status === 'skipped' || (r.status === 'held' && !open(r)))],
    ['Waiting for you', 'waiting', rows.filter((r) => r.status === 'held' && open(r))],
  ];
  const edited = sent.filter((r) => r.edited).length;
  const count = (title: string, n: number) =>
    `${n} ${title.toLowerCase()}${title === 'Sent' && edited ? ` (${edited} edited)` : ''}`;
  const summary = groups.flatMap(([title, , list]) => (list.length ? [count(title, list.length)] : [])).join(', ');
  const text = 'Today in Slack';
  applyChanges(db, [
    {
      table: 'briefs',
      id,
      profile: PROFILE,
      updated_at: now,
      fields: { kind: 'day', text, rows: digestRows(groups), from_at: from, to_at: now },
    },
  ]);
  await push('Today', '', summary, '', '', { kind: 'finished', target: view('mordin') });
  return text;
}
