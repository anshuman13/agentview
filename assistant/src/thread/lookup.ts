import type { Database } from 'bun:sqlite';
import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { stmt, textList, type Profile } from '../core/db.js';
import { hm } from '../core/time.js';
import { searchTranscripts, transcriptText } from '../meetings/transcripts.js';
import { searchWiki } from '../wiki/wikiSearch.js';
import { comesUp, focusOf, NEVER, openItems } from '../focus/rules.js';
import { STOP } from '../../../shared/wiki/claimMatch.js';
import { shownTitle, ymd } from '../../../shared/util.js';

const FOUND = 10;
const LISTED = 60;
const READ_CHARS = 30_000;
const OPEN = ['open', 'suggested', 'unassigned'];
const HIDDEN = ['card', 'goal', 'project'];

type Task = {
  id: string;
  title: string | null;
  text: string | null;
  people: string | null;
  at: number | null;
  status: string | null;
  source_url: string | null;
  done_at: number;
};
type Meeting = {
  id: string;
  title: string | null;
  starts_at: number | null;
  ends_at: number | null;
  people: string | null;
  notes: string | null;
  summary: string | null;
  decisions: string | null;
};

const tasksOf = (db: Database, profile: Profile) =>
  (
    stmt(
      db,
      "SELECT id, title, text, people, at, status, source_url, COALESCE(json_extract(field_times, '$.status'), updated_at) AS done_at FROM items WHERE profile = ? AND deleted = 0",
    ).all(profile) as Task[]
  ).filter((t) => !HIDDEN.includes(t.status ?? ''));

const meetingsOf = (db: Database, profile: Profile) =>
  stmt(
    db,
    'SELECT id, title, starts_at, ends_at, people, notes, summary, decisions FROM meetings WHERE profile = ? AND deleted = 0 ORDER BY starts_at',
  ).all(profile) as Meeting[];

const time = (t: number | null) => (t ? `${ymd(t)} ${hm(t)}` : 'no time');
const taskLine = (t: Task) =>
  `task ${t.id}: ${shownTitle(t)} (${[t.status, t.at && `for ${time(t.at)}`, t.status === 'done' && `done ${time(t.done_at)}`, t.people].filter(Boolean).join(', ')})`;
const meetingLine = (m: Meeting) => `meeting ${m.id}: ${m.title ?? 'Meeting'} (${time(m.starts_at)})`;

const wordsOf = (query: string) => [
  ...new Set(
    query
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 1 && !STOP.has(w)),
  ),
];

function best<T>(rows: T[], words: string[], hay: (row: T) => (string | null)[]) {
  return rows
    .map((row) => {
      const text = hay(row).join(' ').toLowerCase();
      return { row, n: words.filter((w) => text.includes(w)).length };
    })
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, FOUND)
    .map((r) => r.row);
}

export function search(db: Database, profile: Profile, query: string) {
  const words = wordsOf(query);
  const wiki = searchWiki(db, query, profile);
  const claims = wiki.claims.filter((c) => (c.state ?? 'live') === 'live' && !c.superseded_by).slice(0, FOUND);
  return [
    ...best(tasksOf(db, profile), words, (t) => [t.title, t.text, t.people]).map(taskLine),
    ...best(meetingsOf(db, profile).reverse(), words, (m) => [m.title, m.people, m.notes, m.summary, m.decisions]).map(
      meetingLine,
    ),
    ...searchTranscripts(db, words.join(' '), profile, FOUND).map((h) => `said in meeting ${h.id}: ${h.snippet}`),
    ...wiki.pages.filter((p) => (p.state ?? 'live') === 'live').map((p) => `page ${p.id}: ${p.title}`),
    ...claims.map((c) => `on page ${c.page_id} (${c.page_title ?? 'Library'}): ${c.text}`),
  ].join('\n');
}

// Everything open with when it comes up, what is up already first.
function waiting(db: Database, profile: Profile, now: number) {
  return openItems(db, profile)
    .map((r) => ({ r, at: comesUp(r, now) ?? 0 }))
    .sort((a, b) => a.at - b.at)
    .map(({ r, at }) => {
      const when = at === NEVER ? 'you leave it out, as I told you' : at ? `comes up ${time(at)}` : 'is up now';
      const parts = [when, r.at && `for ${time(r.at)}`, r.people, focusOf(r)?.why].filter(Boolean);
      return `task ${r.id}: ${shownTitle(r)} (${parts.join(', ')})`;
    });
}

type Range = { from?: string; to?: string };
const inRange = (t: number | null, { from, to }: Range) =>
  (!from && !to) || (!!t && (!from || ymd(t) >= from) && (!to || ymd(t) <= to));

export function list(
  db: Database,
  profile: Profile,
  what: 'open_tasks' | 'done_tasks' | 'what_waits' | 'meetings',
  range: Range = {},
  now = Date.now(),
) {
  const lines =
    what === 'what_waits'
      ? waiting(db, profile, now)
      : what === 'meetings'
        ? meetingsOf(db, profile)
            .filter((m) => inRange(m.starts_at, range))
            .map(meetingLine)
        : what === 'done_tasks'
          ? tasksOf(db, profile)
              .filter((t) => t.status === 'done' && inRange(t.done_at, range))
              .sort((a, b) => b.done_at - a.done_at)
              .map(taskLine)
          : tasksOf(db, profile)
              .filter((t) => OPEN.includes(t.status ?? '') && inRange(t.at, range))
              .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
              .map(taskLine);
  const more = lines.length - LISTED;
  return [...lines.slice(0, LISTED), ...(more > 0 ? [`${more} more, ask for fewer days`] : [])].join('\n');
}

export type Kind = 'task' | 'meeting' | 'page';

function readMeeting(db: Database, profile: Profile, id: string) {
  const m = meetingsOf(db, profile).find((r) => r.id === id);
  if (!m) return null;
  const part = (name: string, text: string | null) => (text?.trim() ? `${name}:\n${text}` : '');
  return [
    `${m.title ?? 'Meeting'}, ${time(m.starts_at)} to ${time(m.ends_at)}`,
    part('People', textList(m.people).join(', ')),
    part('My notes', m.notes),
    part('Summary', m.summary),
    part('Decisions', textList(m.decisions).join('\n')),
    part('Transcript', transcriptText(db, profile, id)),
  ];
}

function readTask(db: Database, profile: Profile, id: string) {
  const t = tasksOf(db, profile).find((r) => r.id === id);
  return t ? [taskLine(t), t.text ?? '', t.source_url ?? ''] : null;
}

function readPage(db: Database, profile: Profile, id: string) {
  const p = stmt(
    db,
    "SELECT title, summary FROM pages WHERE profile = ? AND id = ? AND deleted = 0 AND COALESCE(state, 'live') = 'live'",
  ).get(profile, id) as { title: string | null; summary: string | null } | null;
  if (!p) return null;
  const claims = stmt(
    db,
    "SELECT text, at FROM facts WHERE profile = ? AND page_id = ? AND deleted = 0 AND COALESCE(state, 'live') = 'live' AND COALESCE(superseded_by, '') = ''",
  ).all(profile, id) as { text: string; at: number | null }[];
  return [p.title ?? '', p.summary ?? '', ...claims.map((c) => `- ${c.text}${c.at ? ` (${ymd(c.at)})` : ''}`)];
}

export function read(db: Database, profile: Profile, type: Kind, id: string, from = 0) {
  const parts = { meeting: readMeeting, task: readTask, page: readPage }[type](db, profile, id);
  if (!parts) return null;
  const text = parts.filter(Boolean).join('\n\n');
  const end = from + READ_CHARS;
  return text.slice(from, end) + (text.length > end ? `\n\n(More follows. Read on with from ${end}.)` : '');
}

export function titleOf(db: Database, profile: Profile, type: Kind, id: string) {
  if (type === 'task') {
    const t = tasksOf(db, profile).find((r) => r.id === id);
    return t ? shownTitle(t) : null;
  }
  const row = stmt(
    db,
    `SELECT title FROM ${type === 'page' ? 'pages' : 'meetings'} WHERE profile = ? AND id = ? AND deleted = 0`,
  ).get(profile, id) as { title: string | null } | null;
  return row && (row.title ?? (type === 'page' ? 'Library' : 'Meeting'));
}

const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();
const said = (text: string | null) => ({ content: [{ type: 'text' as const, text: text || 'Nothing found.' }] });

// The profile is that of the question and is no argument, so the model cannot ask for the other one.
export const lookupTools = (db: Database, profile: Profile) => [
  tool(
    'search',
    'Find my tasks, meetings, meeting transcripts and Library pages by words. Each line starts with the type and id to read or to name as a source.',
    { query: z.string().describe('A few key words') },
    async (a) => said(search(db, profile, a.query)),
  ),
  tool(
    'list',
    'List my open tasks, done tasks or meetings, for some days or for all.',
    {
      what: z
        .enum(['open_tasks', 'done_tasks', 'what_waits', 'meetings'])
        .describe('what_waits: everything open and when you bring it up'),
      from: DATE.describe('First day, as 2026-11-02'),
      to: DATE.describe('Last day, included'),
    },
    async (a) => said(list(db, profile, a.what, a)),
  ),
  tool(
    'read',
    'Read one task, meeting (with its notes, summary, decisions and transcript) or Library page in full.',
    {
      type: z.enum(['task', 'meeting', 'page']),
      id: z.string(),
      from: z.number().int().min(0).optional().describe('Where to read on in a long text'),
    },
    async (a) => said(read(db, profile, a.type, a.id, a.from)),
  ),
];
