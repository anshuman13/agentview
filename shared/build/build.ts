import { isSpecPath } from './specTasks.js';

export const BUILD_COMMAND = {
  name: 'build',
  description:
    'Build a request or spec task by task: [auto] [until HH:MM [find more work]] [helpers N] <request or spec path>',
};

export const BUILD_USAGE =
  'Usage: /build [auto] [until HH:MM [find more work]] [helpers N] <request or .mekk/specs/<slug>.md>. Without auto it waits for Build all after the spec and for you when a task is blocked; with until it starts nothing new after that time, and with find more work it looks for more when all is built before then. /build until HH:MM alone moves the stop time of a running build, and /build helpers N alone sets how many helper agents its next tasks may use (1 unless you set it).';

export const BUILD_CAP_PCT = 95;
// Helpers are picked so the 5-hour pct projects to this at the reset: about 95%, less a margin for swings in the rate.
export const HELPER_TARGET_PCT = 90;
// Points per minute one agent is assumed to burn before there are samples to measure it.
export const DEFAULT_AGENT_RATE = 1;
export const MAX_HELPERS = 3;
// Helpers a build may use unless you set another number.
export const BUILD_HELPERS = 1;
// The last steps of a build on the engine are numbered after this, so they never share a number with a task of the spec.
export const STEP_FROM = 1000;

export type BuildArgs = {
  auto: boolean;
  until: string | null;
  spec: string | null;
  request: string;
  helpers?: number;
  // Look for more work when all is built before the stop time. Without it the build stops then.
  more?: true;
};

export function parseBuild(text: string): BuildArgs | 'usage' | null {
  const m = /^\/build(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  const { rest, ...flags } = leadingFlags((m[1] ?? '').trim());
  const changes = flags.until !== null || flags.helpers !== undefined;
  if (!rest) return changes && !flags.auto ? { ...flags, spec: null, request: '' } : 'usage';
  const spec = !/\s/.test(rest) && isSpecPath(rest) ? rest : null;
  return { ...flags, spec, request: spec ? '' : rest };
}

// `/build helpers N` or `/build until HH:MM` alone: a setting of the running build, not an answer to it.
export function changesBuild(text: string) {
  const b = parseBuild(text);
  return b !== null && b !== 'usage' && !b.spec && !b.request;
}

const PAUSE_REQUEST = new RegExp(
  [
    '^(?:(?:please|ok|okay|hey)[, ]+)*(?:(?:can|could|would) you (?:please )?)?',
    '(?<verb>pause|stop)',
    '(?<what> (?:it|this|(?<build>(?:the|this) (?:build|run))))?',
    '(?<when> (?:now|right now|here|for now|(?<after>(?:after|when|once) (?:this|the|the current) task(?: is (?:done|finished))?)))?',
    '(?<polite>,? (?:please|thanks|thank you))?',
    '(?<end>[.!?\\n]|, |$)',
  ].join(''),
  'i',
);

// after: once the task is done, else at once. more: the message goes on after the request, so the agent reads it too.
export type PauseRequest = { after: boolean; more: boolean };

// A typed message that asks to pause its build: it has to start with the request, in one of these wordings.
export function parsePause(text: string): PauseRequest | null {
  const typed = text.trim();
  const m = PAUSE_REQUEST.exec(typed);
  if (!m?.groups) return null;
  const { verb, what, build, when, after, polite, end } = m.groups;
  const more = /[^\s.!?]/.test(typed.slice(m[0].length));
  // "Stop. Use the other file" corrects the agent, and "Pause, Resume and Stop need icons" is a list.
  if (more && verb.toLowerCase() === 'stop' && !build) return null;
  if (end === ', ' && !what && !when && !polite) return null;
  return { after: Boolean(after), more };
}

function leadingFlags(text: string) {
  let rest = text;
  let auto = false;
  let until: string | null = null;
  let helpers: number | undefined;
  let more = false;
  for (;;) {
    const a = /^auto\b\s*/i.exec(rest);
    const u = /^until\s+(\d{1,2}):(\d{2})\b\s*/i.exec(rest);
    const h = /^helpers\s+(\d{1,2})(?=\s|$)\s*/i.exec(rest);
    if (a) {
      auto = true;
      rest = rest.slice(a[0].length);
    } else if (u && +u[1] < 24 && +u[2] < 60) {
      until = `${u[1].padStart(2, '0')}:${u[2]}`;
      rest = rest.slice(u[0].length);
      // The dot of a path like .mekk/specs/x.md stays.
      const m = /^(?:and )?find more work\b\s*[:,]*(?:\.+(?=\s|$))?\s*/i.exec(rest);
      if (m) {
        more = true;
        rest = rest.slice(m[0].length);
      }
    } else if (h) {
      helpers = +h[1];
      rest = rest.slice(h[0].length);
    } else break;
  }
  return { auto, until, ...(helpers !== undefined && { helpers }), ...(more && { more: true as const }), rest };
}

export function untilAt(hhmm: string, now = Date.now()) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5);

// How a build that starts says when it ends.
export const stopWords = (at: string, more?: boolean | string) =>
  more ? `, looks for more work until ${at}` : `, starts nothing new after ${at}`;

export const notesPath = (spec: string) => spec.replace(/\.(md|markdown|mdx)$/i, '.notes.md');

export function burnRate(samples: { at: number; fiveHour?: number }[]) {
  const pts = samples.filter((p): p is { at: number; fiveHour: number } => p.fiveHour !== undefined);
  let from = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].fiveHour < pts[i - 1].fiveHour) from = i;
  const first = pts[from];
  const last = pts.at(-1);
  if (!first || !last || last.at - first.at < 2 * 60_000) return null;
  return Math.max(0, (last.fiveHour - first.fiveHour) / ((last.at - first.at) / 60_000));
}

// The 5-hour pct and reset, the measured points per minute per running agent (null without samples) and the weekly pct.
// solo: the driver has no subagents, so the round works alone.
// label: whose limits they are (limitLabel).
export type BuildUsage = {
  pct: number;
  resetsAt: number | null;
  perAgent: number | null;
  weekPct: number | null;
  solo?: boolean;
  label?: string;
  // The number of helpers you set for this build.
  helpers?: number;
};

export function helperCount(o: { pct: number; mins: number | null; perAgent: number | null; weekPct: number | null }) {
  if (o.mins === null || (o.weekPct !== null && o.weekPct >= BUILD_CAP_PCT)) return 0;
  const rate = o.perAgent ?? DEFAULT_AGENT_RATE;
  const max = o.perAgent === null ? 1 : MAX_HELPERS;
  let n = 0;
  while (n < max && o.pct + rate * (n + 2) * o.mins <= HELPER_TARGET_PCT) n++;
  return n;
}

export function helperAdvice(
  o: {
    pct: number;
    resetsAt: number | null;
    rate: number | null;
    weekPct: number | null;
    agents: number;
    label?: string;
  },
  now = Date.now(),
) {
  const perAgent = o.rate === null ? null : o.rate / Math.max(1, o.agents);
  const mins = o.resetsAt === null ? null : Math.max(0, (o.resetsAt - now) / 60_000);
  const total = helperCount({ pct: o.pct, mins, perAgent, weekPct: o.weekPct });
  const helpers = Math.max(0, total - Math.max(0, o.agents - 1));
  const who = o.label ? `${o.label} ` : '';
  const why =
    mins === null
      ? `no ${who}5-hour reset known`
      : `${who}5-hour ${o.pct}%, ${Math.round(mins)} min to reset, ${perAgent === null ? 'no measured rate' : `${perAgent.toFixed(2)} pts/min per agent`}`;
  return { helpers, perAgent, mins, why };
}

export const minsTo = (u: BuildUsage, now: number) =>
  u.resetsAt === null ? null : Math.max(0, (u.resetsAt - now) / 60_000);

// Your number goes before the projection, but not past the point where the plan limit itself is close.
function setHelpers(u: BuildUsage) {
  if (u.helpers === undefined) return null;
  const full = u.pct >= HELPER_TARGET_PCT || (u.weekPct !== null && u.weekPct >= BUILD_CAP_PCT);
  return full ? 0 : u.helpers;
}

export const buildHelpers = (u: BuildUsage | null | undefined, now = Date.now()) =>
  u && !u.solo ? (setHelpers(u) ?? Math.min(BUILD_HELPERS, helperCount({ ...u, mins: minsTo(u, now) }))) : 0;

// The testing rules of a build, in one place. AGENTS.md says them in the same words; build.test.ts compares them.
export const TEST_RULE =
  'Each finished piece of a task is checked with `bun run verify` and committed. In a Claude build Mekk does both, else the task does. It starts no app, emulator or test server and takes no pictures. The review tests a finished feature in the real apps and takes all its pictures in that run. What it finds is fixed and tested again, until nothing is wrong.';

// Builds also run in repos that have no verify script.
export const TESTING = `${TEST_RULE} This also holds when the spec or the task asks for more. Without a verify script, run the quick checks AGENTS.md names for the files you changed, never the full check.`;

export const PAUSED_BY_YOU = 'Paused by you';
export const BLOCKED = 'Needs you: a task is blocked';
export const APPROVE = 'Approve the spec: Build all';
export const FAILED = 'The last turn failed';
export const STALLED = 'Needs you: the task stalled twice';
export const REPEATED = 'Needs you: a task was sent 3 times and is not done';
// Why a task is sent again.
export type RetryWhy = 'failed' | 'limit' | 'restart' | 'stall' | 'exit' | 'unfinished' | 'stopped';
// Pauses that wait for your answer.
export const ANSWERED = [BLOCKED, FAILED, STALLED, REPEATED];
export const WAITING_RESET = 'Waiting for the 5-hour reset';
export const RETRYING = 'Retrying';
// The waits before a task goes again after a failure that passes by itself, such as a lost connection.
export const RETRY_MINUTES = [1, 5, 15];
// Pauses that end by themselves at the run's nextAt.
export const endsByItself = (why: string) => why.startsWith(WAITING_RESET) || why.startsWith(RETRYING);
