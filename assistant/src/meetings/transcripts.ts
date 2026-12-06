import { hashId } from '../../../shared/node/ids.js';
import type { Database } from 'bun:sqlite';
import os from 'node:os';
import path from 'node:path';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { snippet } from '../../../shared/text/snippet.js';
import { AUTO_DONE, WAS_UNASSIGNED } from '../../../shared/build/autoDone.js';
import { DROPPED, dropDue } from '../../../shared/tasks/unassigned.js';
import { errText, shownTitle } from '../../../shared/util.js';
import { configDir, isLimited } from '../../../server/src/agent/claude/accounts.js';
import { ACCOUNT_OF } from '../calendar/calendar.js';
import { ask } from '../core/claude.js';
import { getMeta, setMeta, type Profile } from '../core/db.js';
import { loop, once, serial } from '../core/once.js';
import { seenItems } from '../core/seen.js';
import { applyChanges, type Change } from '../core/sync.js';
import { DAY, MIN } from '../../../shared/time.js';
import { docReader, readSaved } from './transcriptDocs.js';
import { proposeWikiUpdates } from '../wiki/wikiUpdates.js';

const WITHIN = 3 * DAY;
export const TRIES = 8;
const REPEAT_TRIES = 2;
const REPEAT_WITHIN = 60 * DAY;
const RETRY = 15 * MIN;
const EXPIRE = 7 * DAY;

const Notes = z.object({
  id: z.string().describe('The meeting id from the list'),
  summary: z.string().describe('3-6 plain sentences: what was decided and what happens next'),
  doc_url: z.string().describe('Link to the doc that holds the transcript'),
  room: z
    .string()
    .nullable()
    .describe('The speaker named after a meeting room (the room microphone), or null when there is none'),
  actions: z
    .array(
      z.object({
        title: z.string().describe('Short imperative task, e.g. "Send the rollout slides to Kim"'),
        context: z.string().describe('One sentence on why, with who asked'),
        due: z
          .string()
          .nullable()
          .describe(
            'ISO date (YYYY-MM-DD) when a deadline day was said, a date-time only when a clock time was said, else null',
          ),
        owner: z
          .enum(['me', 'maybe', 'nobody'])
          .describe('me: certainly mine; maybe: probably mine; nobody: a follow-up no one took'),
      }),
    )
    .describe('Follow-ups that are mine, probably mine, or that nobody took; empty when there are none'),
  others: z
    .array(z.object({ who: z.string(), what: z.string() }))
    .describe('What other people by name said they would do'),
  decisions: z
    .array(z.string())
    .optional()
    .describe('One short line per decision the meeting made, naming what it is about; empty when none'),
});
export type MeetingNotes = z.infer<typeof Notes>;

type Pending = { id: string; title: string; starts_at: number; ends_at: number; room_me: number | null };

const tried = (profile: Profile, id: string) => `transcript:${profile}:${id}`;
const triesOf = (db: Database, profile: Profile, id: string) =>
  (getMeta(db, tried(profile, id)) ?? '0,0').split(',').map(Number);

// A deadline said as a day lands on that day's morning in local time; Date.parse reads a bare date as UTC midnight.
export function dueAt(due: string | null) {
  if (!due) return NaN;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due.trim());
  return day ? new Date(+day[1], +day[2] - 1, +day[3], 9).getTime() : Date.parse(due);
}

// A meeting whose previous occurrence ended without a transcript (missing, or dismissed with no summary) gets fewer tries.
function triesFor(db: Database, profile: Profile, m: Pending) {
  const prev = db
    .prepare(
      "SELECT transcript, summary FROM meetings WHERE profile = ? AND deleted = 0 AND id LIKE 'cal:%' AND title = ? AND starts_at < ? AND starts_at >= ? ORDER BY starts_at DESC LIMIT 1",
    )
    .get(profile, m.title, m.starts_at, m.starts_at - REPEAT_WITHIN) as {
    transcript: string | null;
    summary: string | null;
  } | null;
  return prev && (prev.transcript === 'missing' || (prev.transcript === 'done' && !prev.summary))
    ? REPEAT_TRIES
    : TRIES;
}

// Calendar meetings that ended in the last days and are not processed yet, tried at most TRIES times (REPEAT_TRIES after a previous occurrence without one), RETRY apart.
// A solo meeting (empty people list) is never due. A meeting summarized by hand before it ended is still waiting; one summarized before this state existed is done.
// A personal meeting that is also a work meeting (the personal calendar lists work events) is read in work only.
const WORK_TWIN = "EXISTS (SELECT 1 FROM meetings w WHERE w.profile = 'work' AND w.id = meetings.id AND w.deleted = 0)";

export function dueMeetings(db: Database, profile: Profile, now = Date.now()): Pending[] {
  const rows = db
    .prepare(
      `SELECT id, title, starts_at, ends_at, room_me FROM meetings WHERE profile = ? AND deleted = 0 AND id LIKE 'cal:%' AND people IS NOT '[]' AND (transcript = 'waiting' OR (transcript IS NULL AND (summary IS NULL OR summary = ''))) AND ends_at <= ? AND ends_at >= ? AND (profile <> 'personal' OR NOT ${WORK_TWIN}) ORDER BY ends_at`,
    )
    .all(profile, now, now - WITHIN) as Pending[];
  return rows.filter((m) => {
    const [count, last] = triesOf(db, profile, m.id);
    return count < triesFor(db, profile, m) && now - last >= RETRY;
  });
}

// Counts a try for each meeting with no transcript yet and shows it on the meeting; after the last try it is missing.
// An import stopped by the usage limit only delays the next try and does not count.
export function markTried(db: Database, profile: Profile, meetings: Pending[], now = Date.now(), failed = false) {
  db.transaction(() => {
    const changes: Change[] = [];
    for (const m of meetings) {
      const count = triesOf(db, profile, m.id)[0] + (failed ? 0 : 1);
      setMeta(db, tried(profile, m.id), `${count},${now}`);
      if (!failed)
        changes.push({
          table: 'meetings',
          id: m.id,
          profile,
          updated_at: now,
          fields: { transcript: count >= triesFor(db, profile, m) ? 'missing' : 'waiting', tries: count },
        });
    }
    applyChanges(db, changes);
  })();
}

// Try counts of meetings that ended before the window are no longer read; the last try came after the meeting ended.
export function pruneTried(db: Database, now = Date.now()) {
  db.prepare(
    "DELETE FROM meta WHERE key LIKE 'transcript:%' AND CAST(substr(value, instr(value, ',') + 1) AS INTEGER) < ?",
  ).run(now - WITHIN);
}

export const actionId = (meeting: string, title: string) =>
  `meet:${hashId(`${meeting}\n${title.trim().toLowerCase()}`)}`;

const STATUS = { me: 'open', maybe: 'suggested', nobody: 'unassigned' } as const;

// What saving notes shares between meetings: the item lookup, the items seen before and the changes so far.
type NotesSave = {
  profile: Profile;
  now: number;
  has: ReturnType<Database['prepare']>;
  seen: ReturnType<typeof seenItems>;
  changes: Change[];
};

// Adds one action of a meeting: a task that exists only becomes mine when it waited and the read is sure; a new one is
// added unless it matches a task already tracked.
function addAction(s: NotesSave, n: MeetingNotes, people: string | null, a: MeetingNotes['actions'][number]) {
  const { profile, now } = s;
  const id = actionId(n.id, a.title);
  const old = s.has.get(profile, id) as { status: string | null } | null;
  if (old) {
    if (a.owner === 'me' && (old.status === 'suggested' || old.status === 'unassigned'))
      s.changes.push({ table: 'items', id, profile, updated_at: now, fields: { status: 'open' } });
    return;
  }
  if (s.seen.known(id, a.title, null)) return;
  const status = STATUS[a.owner] ?? 'suggested';
  if (status !== 'unassigned') s.seen.add(id, a.title, null);
  const due = dueAt(a.due);
  s.changes.push({
    table: 'items',
    id,
    profile,
    updated_at: now,
    fields: {
      title: a.title.trim(),
      text: a.context.trim() || null,
      source: 'action',
      source_url: n.doc_url || null,
      people,
      at: Number.isFinite(due) ? due : null,
      status,
      meeting_id: n.id,
    },
  });
}

// The meeting fields one read writes; the transcript waits while the meeting has not ended.
function notesFields(n: MeetingNotes, endsAt: number | null, now: number) {
  return {
    summary: n.summary.trim(),
    room: n.room?.trim() || null,
    others: JSON.stringify(n.others ?? []),
    transcript: (endsAt ?? 0) <= now ? 'done' : 'waiting',
    ...(n.decisions && { decisions: JSON.stringify(n.decisions.map((d) => d.trim()).filter(Boolean)) }),
  };
}

// Writes the summary and adds the actions as tasks linked to the meeting: mine go to Today, probable ones wait for me
// to keep or dismiss them, and ones nobody took stay on the meeting. A task that exists is left alone, so one I finished
// or dismissed does not come back; a suggested or unassigned one becomes mine when a later read is sure. A new action that
// matches a task already tracked, done or dismissed from any source is not added. A personal meeting that is also a work
// meeting gets no actions; they belong to work.
export function saveNotes(db: Database, profile: Profile, found: MeetingNotes[], now = Date.now()) {
  const seen = seenItems(db, profile, now);
  const row = db.prepare(
    `SELECT title, ends_at, profile = 'personal' AND ${WORK_TWIN} AS twin FROM meetings WHERE profile = ? AND id = ? AND deleted = 0`,
  );
  const has = db.prepare('SELECT status FROM items WHERE profile = ? AND id = ? AND deleted = 0');
  const changes: Change[] = [];
  const save: NotesSave = { profile, now, has, seen, changes };
  for (const n of found) {
    const m = row.get(profile, n.id) as { title: string | null; ends_at: number | null; twin: number } | null;
    if (!m || !n.summary.trim()) continue;
    changes.push({ table: 'meetings', id: n.id, profile, updated_at: now, fields: notesFields(n, m.ends_at, now) });
    if (m.twin) continue;
    for (const a of n.actions) if (a.title.trim()) addAction(save, n, m.title, a);
  }
  return applyChanges(db, changes).applied;
}

// Suggested meeting actions I left for a week leave Today and wait on their meeting as unassigned. A task of mine that went
// back to review after rolling over stays.
export function expireSuggested(db: Database, now = Date.now()) {
  const rows = db
    .prepare(
      "SELECT id, profile FROM items WHERE deleted = 0 AND status = 'suggested' AND meeting_id IS NOT NULL AND COALESCE(rolls, 0) = 0 AND CAST(COALESCE(json_extract(field_times, '$.status'), updated_at) AS INTEGER) < ?",
    )
    .all(now - EXPIRE) as { id: string; profile: Profile }[];
  return applyChanges(
    db,
    rows.map((r) => ({
      table: 'items',
      id: r.id,
      profile: r.profile,
      updated_at: now,
      fields: { status: 'unassigned' },
    })),
  ).applied;
}

// Meeting actions nobody took for 14 days are dismissed with tags that say so; Restore brings them back as keep-open.
export function dropStaleUnassigned(db: Database, now = Date.now()) {
  const rows = db
    .prepare(`SELECT items.id, items.profile, items.meeting_id, items.tags, meetings.starts_at, CAST(COALESCE(json_extract(items.field_times, '$.status'), items.updated_at) AS INTEGER) AS since
    FROM items LEFT JOIN meetings ON meetings.profile = items.profile AND meetings.id = items.meeting_id AND meetings.deleted = 0
    WHERE items.deleted = 0 AND items.status = 'unassigned'`)
    .all() as {
    id: string;
    profile: Profile;
    meeting_id: string | null;
    tags: string | null;
    starts_at: number | null;
    since: number;
  }[];
  const key = (r: { profile: string; id: string }) => `${r.profile}:${r.id}`;
  const due = new Set(
    dropDue(
      rows.map((r) => ({
        key: key(r),
        meeting: r.meeting_id ? `${r.profile}:${r.meeting_id}` : null,
        status: 'unassigned',
        tags: r.tags,
        since: r.since,
      })),
      rows
        .filter((r) => r.meeting_id)
        .map((r) => ({ key: `${r.profile}:${r.meeting_id}`, title: null, starts_at: r.starts_at })),
      now,
    ),
  );
  return applyChanges(
    db,
    rows
      .filter((r) => due.has(key(r)))
      .map(
        (r): Change => ({
          table: 'items',
          id: r.id,
          profile: r.profile,
          updated_at: now,
          fields: {
            status: 'dismissed',
            tags: [...new Set([...(r.tags ?? '').split(' ').filter(Boolean), AUTO_DONE, WAS_UNASSIGNED, DROPPED])].join(
              ' ',
            ),
          },
        }),
      ),
  ).applied;
}

// Once: deletes the unassigned personal actions saved before twins were read in work only, since work holds the same actions.
export function dropTwinActions(db: Database, now = Date.now()) {
  if (getMeta(db, 'twin-actions-dropped')) return 0;
  const rows = db
    .prepare(
      `SELECT items.id FROM items JOIN meetings ON meetings.profile = items.profile AND meetings.id = items.meeting_id WHERE items.profile = 'personal' AND items.deleted = 0 AND items.status = 'unassigned' AND items.source = 'action' AND ${WORK_TWIN}`,
    )
    .all() as { id: string }[];
  return db.transaction(() => {
    const { applied } = applyChanges(
      db,
      rows.map(
        (r): Change => ({ table: 'items', id: r.id, profile: 'personal', updated_at: now, deleted: true, fields: {} }),
      ),
    );
    setMeta(db, 'twin-actions-dropped', String(now));
    return applied;
  })();
}

export function saveTranscripts(
  db: Database,
  profile: Profile,
  found: { id: string; doc: string; text: string }[],
  now = Date.now(),
) {
  const put = db.prepare(
    'INSERT OR REPLACE INTO transcripts (profile, id, doc, text, folded, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  db.transaction(() => {
    for (const t of found) put.run(profile, t.id, t.doc, t.text, t.text.toLowerCase(), now);
  })();
}

export function transcriptText(db: Database, profile: Profile, id: string) {
  const row = db.prepare('SELECT text FROM transcripts WHERE profile = ? AND id = ?').get(profile, id) as {
    text: string;
  } | null;
  return row ? readable(row.text) : null;
}

// Meetings whose transcript holds every word, newest first, with a stretch around the first hit; only the profile's when given.
export function searchTranscripts(db: Database, query: string, profile?: Profile, limit = 50) {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 10);
  if (!words.length) return [];
  const rows = db
    .prepare(
      `SELECT t.profile, t.id, t.text FROM transcripts t JOIN meetings m ON m.profile = t.profile AND m.id = t.id AND m.deleted = 0 WHERE ${profile ? 't.profile = ? AND ' : ''}${words.map(() => 'instr(t.folded, ?) > 0').join(' AND ')} ORDER BY m.starts_at DESC LIMIT ?`,
    )
    .all(...(profile ? [profile] : []), ...words, limit) as { profile: Profile; id: string; text: string }[];
  return rows.map((r) => ({ profile: r.profile, id: r.id, snippet: snippet(words, plain(r.text)) }));
}

// Transcript markdown as read: links keep their text, and emphasis, heading and list marks go.
const plain = (text: string) => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*+|^#+\s*|^\s*[-*]\s+/gm, '');

// readable() swaps each escaped character for its index between NUL marks while the other rules run, then puts it back.
const KEPT_MARK = String.fromCharCode(0);
const KEPT_INDEX = new RegExp(`${KEPT_MARK}(\\d+)${KEPT_MARK}`, 'g');

// Transcript markdown for reading: links keep their text, list marks become bullets, emphasis, heading marks and
// backslash escapes go, and runs of blank lines shrink to one.
export function readable(text: string) {
  const kept: string[] = [];
  return text
    .replace(/\\([\\`*_{}[\]()#+\-.!&>|~])/g, (_, c: string) => `${KEPT_MARK}${kept.push(c) - 1}${KEPT_MARK}`)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^(\s*)[-*+]\s+/gm, '$1• ')
    .replace(/\*+|^#+\s*/gm, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(KEPT_INDEX, (_, i: string) => kept[Number(i)]);
}

const formatLines = (instructions: string) =>
  instructions.trim() ? [`Write the summary to this brief: ${instructions.trim().slice(0, 1000)}`] : [];

// What each ended meeting asks of the reader, with the actions already recorded for it.
export function transcriptPrompt(db: Database, profile: Profile, meetings: Pending[], instructions: string) {
  const known = db.prepare(
    'SELECT title, text, status FROM items WHERE profile = ? AND meeting_id = ? AND deleted = 0',
  );
  return [
    'These meetings on my primary Google Calendar have ended:',
    ...meetings.flatMap((m) => {
      const old = (known.all(profile, m.id) as { title: string | null; text: string | null; status: string }[]).filter(
        (a) => a.title?.trim() || a.text?.trim(),
      );
      return [
        `- id ${m.id}, Google Calendar event id ${m.id.slice(4)}: "${m.title}" ${new Date(m.starts_at).toISOString()} to ${new Date(m.ends_at).toISOString()}`,
        ...(m.room_me === 1
          ? ['  I was on the room microphone in this meeting: the speaker named after the room is me.']
          : []),
        ...(m.room_me === 0 ? ['  I was not on the room microphone in this meeting.'] : []),
        ...(old.length
          ? [
              '  Actions already recorded for it; when you find the same action again, use exactly this title:',
              ...old.map((a) => `  - ${shownTitle(a)}`),
            ]
          : []),
      ];
    }),
    '',
    'For each one, get the event and find the attached Google Doc with the meeting transcript (Gemini attaches it as "Notes by Gemini", "Notater fra Gemini" or similar). Read it with the Google Drive read_file_content tool (the Google Docs read_doc tool also works).',
    'If the output is saved to a file because it is large, read that file with read_saved_output, all of it.',
    'Work from the transcript only. Ignore the summary, notes, details and next steps Gemini wrote at the top of the doc; do not copy or rely on them.',
    'I am the calendar owner: the attendee marked as self on the event. Find my name in the transcript.',
    'Call save_meeting_notes once per meeting that has a transcript, in English: a short summary for me, my follow-ups as actions, what others took on, and the decisions made.',
    ...formatLines(instructions),
    'Set room to the speaker named after a meeting room, if there is one.',
    'An action is owner "me" when I said I would do it, someone asked me by name and I agreed, I was named as the owner, or the room microphone said it and I was on it.',
    'An action is owner "maybe" when it is probably mine: the room microphone took it on and I do not speak under my own name, so I was likely in that room.',
    'An action is owner "nobody" when it is a follow-up the group agreed on that no one took.',
    'What another person by name took on goes in others, with their name, not in actions. Write each action as a task for me.',
    'Say things directly and briefly. Do not use the em dash character.',
    'Skip meetings without a Gemini notes doc. Do not do anything else.',
  ].join('\n');
}

const readSavedTool = (root: string) =>
  tool(
    'read_saved_output',
    'Read a tool output that was too large and was saved to a file, 30000 characters at a time.',
    { path: z.string(), offset: z.number().int().min(0).optional() },
    async (a) => {
      try {
        return { content: [{ type: 'text' as const, text: readSaved(root, a.path, a.offset) }] };
      } catch (err) {
        return { content: [{ type: 'text' as const, text: errText(err) }], isError: true };
      }
    },
  );

// Asks Claude to read the transcript in the Gemini doc attached to each meeting's event and saves what it finds.
async function readTranscripts(db: Database, profile: Profile, meetings: Pending[], now: number, instructions = '') {
  const found: MeetingNotes[] = [];
  const save = tool(
    'save_meeting_notes',
    'Save the summary and my actions for one meeting.',
    Notes.shape,
    async (a) => {
      found.push(a);
      return { content: [{ type: 'text', text: 'saved' }] };
    },
  );
  const dir = configDir(ACCOUNT_OF[profile]);
  const root = dir ?? path.join(os.homedir(), '.claude');
  const docs = docReader(root);
  const saved = readSavedTool(root);
  const prompt = transcriptPrompt(db, profile, meetings, instructions);
  let failure: string | null = null;
  for await (const m of ask(ACCOUNT_OF[profile], prompt, {
    model: 'sonnet',
    maxTurns: 10 + meetings.length * 4,
    env: { MAX_MCP_OUTPUT_TOKENS: '100000' },
    mcpServers: { assistant: createSdkMcpServer({ name: 'assistant', tools: [save, saved] }) },
    allowedTools: [
      'mcp__claude_ai_Google_Calendar__get_event',
      'mcp__claude_ai_Google_Drive__read_file_content',
      'mcp__claude_ai_Google_Drive__search_files',
      'mcp__claude_ai_Google_Docs__read_doc',
      'mcp__assistant__save_meeting_notes',
      'mcp__assistant__read_saved_output',
    ],
    permissionMode: 'dontAsk',
  })) {
    docs.see(m);
    if (m.type === 'result' && m.subtype !== 'success') failure = m.subtype;
  }
  const ids = new Set(meetings.map((m) => m.id));
  const mine = found.filter((n) => ids.has(n.id) && n.summary.trim());
  // A run that hit the turn limit keeps the notes it saved before it stopped.
  if (failure && !mine.length) throw new Error(`Transcript import ended with ${failure}`);
  saveTranscripts(
    db,
    profile,
    mine.flatMap((n) => {
      const t = docs.textFor(n.doc_url, mine.length === 1);
      return t ? [{ id: n.id, ...t }] : [];
    }),
    now,
  );
  return { saved: saveNotes(db, profile, mine, now), found: new Set(mine.map((n) => n.id)) };
}

export class NotFound extends Error {}

// The manual sync and the background run of a profile take turns, so a meeting is never read twice at once.
const lock = (profile: Profile) => `transcripts:${profile}`;

// The manual sync for one meeting, at any time after it started, replacing an earlier summary.
export async function syncTranscript(db: Database, profile: Profile, id: string, now = Date.now(), instructions = '') {
  const m = db
    .prepare(
      "SELECT id, title, starts_at, ends_at, room_me FROM meetings WHERE profile = ? AND id = ? AND deleted = 0 AND id LIKE 'cal:%'",
    )
    .get(profile, id) as Pending | null;
  if (!m) throw new NotFound('No calendar meeting with that id');
  return once(`${profile}:${id}`, () =>
    serial(lock(profile), async () => (await readTranscripts(db, profile, [m], now, instructions)).saved),
  );
}

// Each profile and step logs its own failure, so one that throws does not skip the rest of the tick.
async function step(name: string, fn: () => unknown) {
  try {
    await fn();
  } catch (err) {
    console.error(`${name}:`, errText(err));
  }
}

export function startTranscripts(db: () => Database, every = 5 * MIN) {
  loop(
    'transcripts',
    every,
    async () => {
      for (const profile of Object.keys(ACCOUNT_OF) as Profile[]) {
        await step(`transcripts ${profile}`, () =>
          serial(lock(profile), async () => {
            // A few at a time, so a backlog after a weekend never runs past the turn limit on every try.
            const due = dueMeetings(db(), profile).slice(0, 5);
            if (!due.length) return;
            try {
              const { found } = await readTranscripts(db(), profile, due, Date.now());
              markTried(
                db(),
                profile,
                due.filter((m) => !found.has(m.id)),
              );
              if (found.size) console.log(`transcripts ${profile}: ${found.size} meetings summarized`);
            } catch (err) {
              markTried(db(), profile, due, Date.now(), isLimited(ACCOUNT_OF[profile]));
              console.error(`transcripts ${profile}:`, errText(err));
            }
          }),
        );
      }
      await step('expire suggested', () => expireSuggested(db()));
      await step('drop stale unassigned', () => dropStaleUnassigned(db()));
      await step('prune tries', () => pruneTried(db()));
      await step('wiki updates', () => proposeWikiUpdates(db()));
    },
    true,
  );
}
