import type { Database } from 'bun:sqlite';
import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { ACCOUNT_OF } from '../calendar/calendar.js';
import { GMAIL_THREAD } from '../calendar/gmail.js';
import { getMeta, setMeta, type Profile } from '../core/db.js';
import { connectedServers, scanPaused } from '../core/claude.js';
import { loop } from '../core/once.js';
import { runScan, type Counts, type Scanner } from '../core/scan.js';
import { applyChanges } from '../core/sync.js';
import { closeChange, keptOpen } from '../core/autoClose.js';
import { maybeDone, maybeDonePatch } from '../../../shared/build/autoDone.js';
import { inWeekHours, localDate } from '../core/time.js';
import { dayStart, DAY, HOUR, MIN } from '../../../shared/time.js';
import { taskContextTool } from '../slack/draft.js';
import { shownTitle, ymd } from '../../../shared/util.js';
import { run, slackConfig } from '../slack/slack.js';

export const MAX_CHECKS = 40;
const SEEN = 'donecheck:seen';
// Rollover moves these every morning; they do not count as the user touching a task.
const ROLL_FIELDS = new Set(['at', 'rolls', 'rolled_from']);

export type CheckTask = {
  id: string;
  profile: Profile;
  title: string | null;
  text: string | null;
  source: string | null;
  source_url: string | null;
  status: string;
  tags: string | null;
  field_times: string | null;
  rolls?: number | null;
};

// Done verdicts the evidence rule turned down, per profile and task, for the morning brief's "Maybe done" rows.
export type Rejected = { url: string; reason: string; at: number; count?: number };
const MAX_REJECTS = 3;
const rejectedKey = (profile: Profile) => `donecheck:rejected:${profile}`;
export const rejectedOf = (db: Database, profile: Profile) =>
  JSON.parse(getMeta(db, rejectedKey(profile)) ?? '{}') as Record<string, Rejected>;

const seenTimes = (db: Database) => JSON.parse(getMeta(db, SEEN) ?? '{}') as Record<string, number>;

export function markChecked(db: Database, ids: string[], now: number) {
  const seen = seenTimes(db);
  for (const id of ids) seen[id] = now;
  for (const [id, t] of Object.entries(seen)) if (t < now - 30 * DAY) delete seen[id];
  setMeta(db, SEEN, JSON.stringify(seen));
}

// Open and suggested tasks of every source but calendar and points, and unassigned meeting actions changed in the last
// 30 days, that nobody touched since before today's local midnight,
// so a task touched any time yesterday is checked this morning, oldest check first. The check's own Maybe done writes
// to text and tags (at the task's checked time or its rejected entry's time) do not count as a touch.
// A task the user reopened after the check closed it (tag keep-open) is left alone for 14 days.
export function pickTasks(db: Database, profile: Profile, now: number, max = MAX_CHECKS): CheckTask[] {
  const rows = db
    .prepare(
      "SELECT id, profile, title, text, source, source_url, status, tags, field_times, rolls FROM items WHERE profile = ? AND deleted = 0 AND (status IN ('open', 'suggested') OR (status = 'unassigned' AND updated_at > ?)) AND COALESCE(source, '') NOT IN ('calendar', 'points', 'job', 'meeting')",
    )
    .all(profile, now - 30 * DAY) as CheckTask[];
  const times = (r: CheckTask) => JSON.parse(r.field_times ?? '{}') as Record<string, number>;
  const demoted = (r: CheckTask) => r.status === 'suggested' && (r.rolls ?? 0) >= 3;
  const seen = seenTimes(db);
  const kept = rejectedOf(db, profile);
  const ownWrite = (r: CheckTask, f: string, t: number) =>
    (f === 'text' || f === 'tags') && (t === seen[r.id] || t === kept[r.id]?.at);
  const touched = (r: CheckTask) =>
    Math.max(
      0,
      ...Object.entries(times(r))
        .filter(([f, t]) => !ROLL_FIELDS.has(f) && !(f === 'status' && demoted(r)) && !ownWrite(r, f, t))
        .map(([, t]) => t),
    );
  const midnight = dayStart(now);
  return rows
    .filter((r) => touched(r) < midnight && !keptOpen(r, now))
    .sort((a, b) => (seen[a.id] ?? 0) - (seen[b.id] ?? 0))
    .slice(0, max);
}

// Open becomes done and suggested or unassigned dismissed, with the reason and evidence on the task and the auto-done tag.
export function closeTask(db: Database, task: CheckTask, reason: string, url: string, now: number) {
  applyChanges(db, [closeChange(task, reason, url, now)]);
}

// A dry run's answer for one task: the verdict, and whether the evidence rule would close it.
export type DryRow = { id: string; title: string; verdict: string; url?: string; reason?: string; kept: boolean };

export type PrState = { state: string; title: string };
export type GhRunner = (url: string) => Promise<PrState>;
const ghPr: GhRunner = async (url) => {
  const p = Bun.spawn(['gh', 'pr', 'view', url, '--json', 'state,title'], {
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 30_000,
  });
  const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  if (code !== 0) throw new Error(`gh pr view exited ${code}`);
  return JSON.parse(out) as PrState;
};
const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;

// Closes, without a model call, the tasks whose source or text holds a PR URL the auto-merge merged, or a GitHub PR
// URL that gh reports as merged (one call per URL; a failing call leaves the task for the model). Returns the rest.
export async function closeShipped(db: Database, tasks: CheckTask[], now: number, gh: GhRunner = ghPr, dry?: DryRow[]) {
  const prs = new Map<string, { title: string; url: string }[]>();
  const shipped = (p: Profile) => {
    let list = prs.get(p);
    if (!list) {
      list = db.prepare('SELECT title, url FROM shipped_prs WHERE profile = ?').all(p) as {
        title: string;
        url: string;
      }[];
      prs.set(p, list);
    }
    return list;
  };
  const states = new Map<string, Promise<PrState | null>>();
  const stateOf = (url: string) => {
    let state = states.get(url);
    if (!state) {
      state = gh(url).catch(() => null);
      states.set(url, state);
    }
    return state;
  };
  const rest: CheckTask[] = [];
  for (const t of tasks) {
    const hay = `${t.source_url ?? ''} ${t.text ?? ''}`;
    const pr =
      shipped(t.profile).find((p) => new RegExp(`${p.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(hay)) ??
      (await mergedPr(hay, stateOf));
    if (pr && dry)
      dry.push({
        id: t.id,
        title: shownTitle(t),
        verdict: 'done',
        url: pr.url,
        reason: `PR merged: ${pr.title}`,
        kept: true,
      });
    else if (pr) {
      closeTask(db, t, `PR merged: ${pr.title}`, pr.url, now);
      markChecked(db, [t.id], now);
    } else rest.push(t);
  }
  return rest;
}

// The first GitHub PR URL in hay that gh reports as merged, asked in order of appearance.
async function mergedPr(hay: string, stateOf: (url: string) => Promise<PrState | null>) {
  for (const url of new Set(hay.match(PR_URL) ?? [])) {
    const s = await stateOf(url);
    if (s?.state === 'MERGED') return { title: s.title, url };
  }
  return undefined;
}

const READ_TOOLS = [
  'mcp__claude_ai_Slack__slack_search_public_and_private',
  'mcp__claude_ai_Slack__slack_read_thread',
  'mcp__claude_ai_Gmail__search_threads',
  'mcp__claude_ai_Gmail__get_thread',
  ...['get_issue', 'list_issues', 'list_comments'].flatMap((t) => [`mcp__linear__${t}`, `mcp__claude_ai_Linear__${t}`]),
];

const Check = z.object({
  id: z.string().describe('The task id'),
  verdict: z.enum(['done', 'open', 'unsure']),
  url: z.string().optional().describe('For done: the link from a tool result that shows it was done'),
  reason: z.string().optional().describe('For done: one short line on what shows it was done'),
});
export type Verdict = z.infer<typeof Check>;

// The sources a profile's account can search, from the MCP servers its runs load.
export function checkSources(servers: string[], slackMe: string | null | undefined = slackConfig()?.me) {
  return {
    slack: !!slackMe && servers.includes('claude_ai_Slack'),
    linear: servers.includes('claude_ai_Linear'),
    gmail: servers.includes('claude_ai_Gmail'),
  };
}

export function checkPrompt(
  tasks: CheckTask[],
  now: number,
  servers: string[],
  slackMe: string | null | undefined = slackConfig()?.me,
) {
  const has = checkSources(servers, slackMe);
  const own = [has.slack && `my own Slack messages (from:<@${slackMe}>)`, has.gmail && 'my sent mail (in:sent)']
    .filter(Boolean)
    .join(' and ');
  const search = [
    own && `Search ${own} for the task${has.slack ? ' with slack_search_public_and_private' : ''}`,
    has.linear && 'read Linear issues it names',
  ]
    .filter(Boolean)
    .join(', and ');
  const names = [has.slack && 'Slack', has.gmail && 'Gmail', has.linear && 'Linear'].filter(Boolean).join(', ');
  return [
    `Today is ${localDate(now)}. For each of my tasks below, find out whether I have already done it or the thing it waits for has happened.`,
    `Only read: never send, reply, comment, create or change anything in ${names} or anywhere else.`,
    `Use task_context for a task to see wiki claims, Slack decisions, shipped PRs and my notes on it.${search ? ` ${search}.` : ''}`,
    "A task is done only when a tool result shows I did it or the thing it waits for happened. Give that result's link as url and one short line as reason. Never make up a link.",
    ...(has.slack
      ? [
          'For Slack give the permalink of the message that shows it, copied from the search result, not a link built from a thread or channel.',
        ]
      : []),
    ...(has.gmail
      ? [`For a Gmail thread give its viewUrl, or ${GMAIL_THREAD}<thread id> when the result has no link.`]
      : []),
    'Say open when it clearly is not done yet, and unsure when you cannot tell. When in doubt, say unsure.',
    '',
    'Tasks:',
    ...tasks.map(
      (t) => `- ${t.id} [${t.source ?? 'hand'}] ${shownTitle(t)}${t.source_url ? ` (${t.source_url})` : ''}`,
    ),
    '',
    'Call save_checks after every 10 tasks with their verdicts, and once more for the rest, so every task gets one entry. Stop when all are saved. Do not use the em dash character.',
  ].join('\n');
}

const trimUrl = (url: string) => url.replace(/[.,;:!?'"`)\]}>]+$/, '');
const urlsIn = (text: string) => new Set((text.match(/https?:\/\/[^\s"'`<>\\]+/g) ?? []).map(trimUrl));
const slackMessage = (url: string) =>
  url.match(/^https:\/\/[\w-]+\.slack\.com\/archives\/[A-Z0-9]+\/p\d+(?=$|\?)/)?.[0];
const threadIn = (url: string, text: string) => {
  const id = url.startsWith(GMAIL_THREAD) ? url.slice(GMAIL_THREAD.length) : '';
  return /^[A-Za-z0-9_-]+$/.test(id) && new RegExp(`(^|[^A-Za-z0-9_-])${id}($|[^A-Za-z0-9_-])`).test(text);
};

// Closes tasks with a done verdict and an http link that a tool result of the pass showed exactly; the task's own link
// counts only when a tool result returned it. A Gmail thread link also counts when a tool result named its thread id,
// and a Slack permalink when a tool result showed the same message's permalink with or without its query. Tool results
// come JSON-escaped, so escaped slashes are undone first.
// A done verdict the rule turns down counts as rejected, is logged and keeps its old checked time, so the next pass
// picks it first, until its third rejection in a row; every other sent task gets today's checked time.
// A dry run lists every verdict in dry and writes nothing.
export function saveChecks(
  db: Database,
  tasks: CheckTask[],
  verdicts: Verdict[],
  now: number,
  results = '',
  dry?: DryRow[],
) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const seen = results.replace(/\\+\//g, '/');
  const shown = urlsIn(seen);
  const shownSlack = new Set([...shown].map(slackMessage).filter(Boolean));
  let closed = 0;
  const rejected = new Set<string>();
  for (const v of verdicts) {
    const t = byId.get(v.id);
    if (!t) continue;
    const url = trimUrl(v.url?.trim() ?? '');
    const kept = v.verdict === 'done' && linkShown(url, seen, shown, shownSlack) && !ownSource(t, url);
    if (dry) dry.push({ id: t.id, title: shownTitle(t), verdict: v.verdict, url: v.url, reason: v.reason, kept });
    if (v.verdict === 'done' && !kept) {
      rejected.add(t.id);
      logRejected(t.id, url, v.reason);
    }
    if (!kept || dry) continue;
    closeTask(db, t, v.reason?.trim() || 'done', url, now);
    closed++;
  }
  finishPass(db, tasks, verdicts, rejected, now, dry);
  return { closed, rejected: rejected.size };
}

function logRejected(id: string, url: string, reason: string | undefined) {
  console.error(`donecheck rejected ${id}: ${url || 'no link'} (${reason?.trim() || 'no reason'})`);
}

// A dry run lists the tasks no verdict answered; a real pass keeps the rejections and marks the rest checked.
function finishPass(
  db: Database,
  tasks: CheckTask[],
  verdicts: Verdict[],
  rejected: Set<string>,
  now: number,
  dry: DryRow[] | undefined,
) {
  if (dry) {
    listUnsaved(tasks, verdicts, dry);
    return;
  }
  const capped = keepRejected(db, tasks, verdicts, rejected, now);
  markChecked(
    db,
    tasks.filter((t) => !rejected.has(t.id) || capped.has(t.id)).map((t) => t.id),
    now,
  );
}

// A link counts when a tool result returned it, named its Gmail thread or showed the same Slack message.
function linkShown(url: string, seen: string, shown: Set<string>, shownSlack: Set<string | undefined>) {
  return /^https?:\/\/\S+$/.test(url) && (shown.has(url) || threadIn(url, seen) || shownSlack.has(slackMessage(url)));
}

// A meeting action's own source link is not proof that it was done.
const ownSource = (t: CheckTask, url: string) => t.source === 'action' && url === trimUrl(t.source_url ?? '');

function listUnsaved(tasks: CheckTask[], verdicts: Verdict[], dry: DryRow[]) {
  const answered = new Set(verdicts.map((v) => v.id));
  for (const t of tasks)
    if (!answered.has(t.id)) dry.push({ id: t.id, title: shownTitle(t), verdict: 'unsaved', kept: false });
}

// Keeps each rejected verdict's link, reason, time and run of rejections, and drops a task's entry once a pass gives
// it another verdict. A task with an entry carries the maybe-done tag and its "Maybe done" line; both go when the entry
// does. An entry whose task lost the tag (the user said Not done, or deleted it) is dropped, and a kept-open task gets
// none. Returns the tasks rejected MAX_REJECTS or more times in a row.
function keepRejected(db: Database, tasks: CheckTask[], verdicts: Verdict[], rejected: Set<string>, now: number) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const capped = new Set<string>();
  const rowOf = db.prepare('SELECT text, tags, field_times FROM items WHERE profile = ? AND id = ? AND deleted = 0');
  for (const profile of new Set(tasks.map((t) => t.profile))) {
    const kept = rejectedOf(db, profile);
    const before = new Set(Object.keys(kept));
    const row = (id: string) =>
      rowOf.get(profile, id) as { text: string | null; tags: string | null; field_times: string | null } | null;
    dropUntagged(kept, before, row);
    for (const v of verdicts) {
      if (byId.get(v.id)?.profile !== profile) continue;
      if (noteVerdict(kept, v, rejected.has(v.id), row(v.id), now)) capped.add(v.id);
    }
    dropOld(kept, now);
    setMeta(db, rejectedKey(profile), JSON.stringify(kept));
    for (const id of new Set([...before, ...Object.keys(kept)])) markMaybe(db, profile, id, kept[id], now);
  }
  return capped;
}

// Drops the entries whose task is gone or no longer carries the maybe-done tag.
function dropUntagged(
  kept: Record<string, Rejected>,
  ids: Set<string>,
  row: (id: string) => { text: string | null; tags: string | null } | null,
) {
  for (const id of ids) {
    const r = row(id);
    if (!r || !maybeDone(r.tags, r.text)) delete kept[id];
  }
}

function dropOld(kept: Record<string, Rejected>, now: number) {
  for (const [id, r] of Object.entries(kept)) if (r.at < now - 30 * DAY) delete kept[id];
}

// Counts one more rejection of v in kept, or drops its entry when the pass gave it another verdict or the task is kept
// open. Returns whether it has now been rejected MAX_REJECTS or more times in a row.
function noteVerdict(
  kept: Record<string, Rejected>,
  v: Verdict,
  rejectedNow: boolean,
  r: { tags: string | null; field_times: string | null } | null,
  now: number,
) {
  if (!rejectedNow || !r || keptOpen(r, now)) {
    delete kept[v.id];
    return false;
  }
  const count = kept[v.id] ? (kept[v.id].count ?? 1) + 1 : 1;
  kept[v.id] = { url: trimUrl(v.url?.trim() ?? ''), reason: v.reason?.trim() ?? '', at: now, count };
  return count >= MAX_REJECTS;
}

function markMaybe(db: Database, profile: Profile, id: string, entry: Rejected | undefined, now: number) {
  const row = db
    .prepare('SELECT text, tags FROM items WHERE profile = ? AND id = ? AND deleted = 0')
    .get(profile, id) as { text: string | null; tags: string | null } | null;
  if (!row || (!entry && !maybeDone(row.tags, row.text))) return;
  const next = maybeDonePatch(row.tags, row.text, entry ? { reason: entry.reason, url: entry.url } : null);
  if (next.tags === (row.tags ?? '') && next.text === (row.text ?? '')) return;
  applyChanges(db, [{ table: 'items', id, profile, updated_at: now, fields: next }]);
}

// A runner without servers is taken to have Slack, Linear and Gmail.
type Runner = ((
  prompt: string,
  tools: Parameters<typeof run>[2],
  done: () => boolean,
  profile: Profile,
  onResult: (text: string) => void,
) => Promise<unknown>) & { servers?: (profile: Profile) => Promise<string[]> };
const ALL_SERVERS = ['claude_ai_Slack', 'claude_ai_Linear', 'claude_ai_Gmail'];
const haiku: Runner = Object.assign(
  (
    prompt: string,
    tools: Parameters<typeof run>[2],
    done: () => boolean,
    profile: Profile,
    onResult: (text: string) => void,
  ) => run(prompt, 'haiku', tools, 40, done, READ_TOOLS, undefined, ACCOUNT_OF[profile], onResult),
  {
    servers: (profile: Profile) => connectedServers(ACCOUNT_OF[profile]),
  },
);

// One done check for a profile: shipped PRs close without the model, the rest go to one Haiku pass. Haiku saves in
// batches; whatever came in is saved when the pass ends, and every sent task gets its checked time even on a failure.
export async function doneCheck(
  db: Database,
  profile: Profile,
  now = Date.now(),
  model = haiku,
  gh = ghPr,
  dry?: DryRow[],
): Promise<Counts> {
  const picked = pickTasks(db, profile, now);
  const rest = await closeShipped(db, picked, now, gh, dry);
  const shipped = picked.length - rest.length;
  if (!rest.length) return { checked: picked.length, closed: shipped, saved: 0, unsaved: 0 };
  const servers = (await model.servers?.(profile)) ?? ALL_SERVERS;
  const has = checkSources(servers);
  if (!has.slack && !has.linear && !has.gmail)
    return { checked: picked.length, closed: shipped, saved: 0, unsaved: rest.length, connectors: 0 };
  const sent = new Set(rest.map((t) => t.id));
  const saved = new Map<string, Verdict>();
  const save = tool(
    'save_checks',
    'Save the verdicts for some tasks. Call it after every 10 tasks and once more for the rest.',
    { checks: z.array(Check) },
    async (a) => {
      for (const c of a.checks) if (sent.has(c.id)) saved.set(c.id, c);
      const left = rest.length - saved.size;
      return { content: [{ type: 'text' as const, text: left ? `saved, ${left} tasks left` : 'saved, all done' }] };
    },
  );
  let results = '';
  let failed: unknown = null;
  await model(
    checkPrompt(rest, now, servers),
    [save, taskContextTool(db, now, profile)],
    () => saved.size >= rest.length,
    profile,
    (text) => (results += `${text}\n`),
  ).catch((err) => (failed = err));
  const { closed, rejected } = saveChecks(db, rest, [...saved.values()], now, results, dry);
  if (failed) throw Object.assign(failed instanceof Error ? failed : new Error(String(failed)), { saved: saved.size });
  if (!saved.size) throw new Error('Haiku did not save the done check');
  return {
    checked: picked.length,
    closed: shipped + closed,
    saved: saved.size,
    unsaved: rest.length - saved.size,
    rejected,
  };
}

type Paused = (db: Database, profile: Profile, now: number) => Promise<boolean>;
const paused: Paused = (db, profile, now) => scanPaused(db, ACCOUNT_OF[profile], 'donecheck', now);

type Tries = { tries: number; started?: number; failed?: number };
const HUB_START = Date.now();
const PASS_MAX = 30 * MIN;
// The day's tries for a profile. A pass with no failure that started before this hub process or longer ago than any
// pass runs was cut off (the hub was killed mid-pass), so it counts as failed at its start.
export function doneCheckTries(value: string | null, now: number, hubStart = HUB_START): Tries | null {
  if (value == null) return null;
  const v = JSON.parse(value) as Tries | number;
  if (typeof v !== 'object') return { tries: 2 };
  if (v.failed == null && v.started != null && (v.started < hubStart || now - v.started > PASS_MAX))
    return { ...v, failed: v.started };
  return v;
}

// One recorded done check for a profile, counted as one of that day's tries; a call while it runs joins it. The day key
// holds the start time while the pass runs. A run that failed without saving any verdict notes the failure time for the retry.
export function checkProfile(db: Database, profile: Profile, now = Date.now(), model = haiku) {
  return runScan(db, `donecheck:${profile}`, async () => {
    const key = `donecheck:${profile}:${ymd(now)}`;
    const tries = (doneCheckTries(getMeta(db, key), now)?.tries ?? 0) + 1;
    setMeta(db, key, JSON.stringify({ tries, started: now }));
    try {
      const counts = await doneCheck(db, profile, now, model);
      setMeta(db, key, JSON.stringify({ tries }));
      return counts;
    } catch (err) {
      setMeta(db, key, JSON.stringify((err as { saved?: number } | null)?.saved ? { tries } : { tries, failed: now }));
      throw err;
    }
  });
}

// The same pass as checkProfile, writing nothing: no closes, checked times, day key or scan row. Answers each task's verdict.
export async function dryCheck(db: Database, profile: Profile, now = Date.now(), model = haiku, gh = ghPr) {
  const rows: DryRow[] = [];
  const counts = await doneCheck(db, profile, now, model, gh, rows);
  return { ...counts, closed: rows.filter((r) => r.kept).length, rows };
}

// "Check now" for one profile's done check: skipped at the usage limit like the daily run.
export const doneCheckScan = (profile: Profile, model = haiku, isPaused = paused): Scanner => ({
  setUp: () => true,
  paused: (db) => isPaused(db, profile, Date.now()),
  run: (db) => checkProfile(db, profile, Date.now(), model),
  dry: (db) => dryCheck(db, profile, Date.now(), model),
});

// Weekdays from 07:00 each profile gets one done check a day, skipped while its account is at the usage limit. A run
// that failed without saving any verdict, or was cut off by a hub restart, gets one more try at least an hour later; the result is under scan:donecheck:<profile>.
export async function runDoneChecks(
  db: Database,
  now = Date.now(),
  model = haiku,
  isPaused = paused,
  hubStart = HUB_START,
) {
  const ran: Profile[] = [];
  for (const profile of Object.keys(ACCOUNT_OF) as Profile[]) {
    if (!inWeekHours(now, 7, 19, profile === 'personal')) continue;
    const key = `donecheck:${profile}:${ymd(now)}`;
    db.prepare('DELETE FROM meta WHERE substr(key, 1, length(?)) = ? AND key != ?').run(
      `donecheck:${profile}:`,
      `donecheck:${profile}:`,
      key,
    );
    const prev = doneCheckTries(getMeta(db, key), now, hubStart);
    if (prev && (prev.tries >= 2 || prev.failed == null || now - prev.failed < HOUR)) continue;
    if (await isPaused(db, profile, now)) continue;
    ran.push(profile);
    await checkProfile(db, profile, now, model).catch((err) =>
      console.error(`donecheck ${profile}:`, err instanceof Error ? err.message : err),
    );
  }
  return ran;
}

export function startDoneCheck(db: () => Database, every = 60_000) {
  db().prepare("DELETE FROM meta WHERE key = 'scan:donecheck'").run();
  loop('donecheck', every, () => runDoneChecks(db()));
}
