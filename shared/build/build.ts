import { plural } from '../util.js';
import { approvedDesign, LIST_SCREENS, LIST_THEN, type ScreenVersion } from './design.js';
import { isSpecPath, specPrompt } from './specTasks.js';
import { startNow, type OpenTask } from './taskPart.js';

export const BUILD_COMMAND = {
  name: 'build',
  description: 'Build a request or spec task by task: [auto] [until HH:MM] [helpers N] <request or spec path>',
};

export const BUILD_USAGE =
  'Usage: /build [auto] [until HH:MM] [helpers N] <request or .mekk/specs/<slug>.md>. Without auto it waits for Build all after the spec and for you when a task is blocked; with until it finds more work for the goal until that time. /build until HH:MM alone moves the stop time of a running build, and /build helpers N alone sets how many helper agents its next tasks may use (0 to 5, 1 unless you set it).';

export const BUILD_CAP_PCT = 95;
// Helpers are picked so the 5-hour pct projects to this at the reset: about 95%, less a margin for swings in the rate.
export const HELPER_TARGET_PCT = 90;
// Points per minute one agent is assumed to burn before there are samples to measure it.
export const DEFAULT_AGENT_RATE = 1;
export const MAX_HELPERS = 3;
// Helpers a build may use unless you set another number, and the most you can set.
export const BUILD_HELPERS = 1;
// The last steps of a build on the engine are numbered after this, so they never share a number with a task of the spec.
export const STEP_FROM = 1000;
export const MAX_SET_HELPERS = 5;

export type BuildArgs = { auto: boolean; until: string | null; spec: string | null; request: string; helpers?: number };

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
  for (;;) {
    const a = /^auto\b\s*/i.exec(rest);
    const u = /^until\s+(\d{1,2}):(\d{2})\b\s*/i.exec(rest);
    const h = /^helpers\s+(\d)(?=\s|$)\s*/i.exec(rest);
    if (a) {
      auto = true;
      rest = rest.slice(a[0].length);
    } else if (u && +u[1] < 24 && +u[2] < 60) {
      until = `${u[1].padStart(2, '0')}:${u[2]}`;
      rest = rest.slice(u[0].length);
    } else if (h && +h[1] <= MAX_SET_HELPERS) {
      helpers = +h[1];
      rest = rest.slice(h[0].length);
    } else break;
  }
  return { auto, until, ...(helpers !== undefined && { helpers }), rest };
}

export function untilAt(hhmm: string, now = Date.now()) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5);

export const notesPath = (spec: string) => spec.replace(/\.(md|markdown|mdx)$/i, '.notes.md');

export const buildSpecPrompt = (request: string) =>
  `${specPrompt(request)}\n\nStart the spec with a "Goal:" line saying what done looks like, and after it a line "Final check: \`<command>\`" with the one command that runs all of this repo's checks. It runs once when every task is done, together with a review of the whole diff; write "Final check: skip" when the build is one small task. Merge like changes into one task: the same change on desktop and Android, or the same split, move or rename across several files, is one task, and code two places share goes into one shared module in the task that first needs it. Each task runs in a fresh context, so fewer, fuller tasks cost less than many tiny ones.`;

// The first turn of a build: the list of screens, and in the same turn the spec when none of them needs a design.
export const buildStartPrompt = (request: string) => `${LIST_SCREENS} ${LIST_THEN}\n\n${buildSpecPrompt(request)}`;

// The spec turn after the design step.
export const designedSpecPrompt = (request: string, slug: string, approved: ScreenVersion[]) =>
  `${approvedDesign(slug, approved)}\n\n${buildSpecPrompt(request)}`;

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

const minsTo = (u: BuildUsage, now: number) => (u.resetsAt === null ? null : Math.max(0, (u.resetsAt - now) / 60_000));

// Your number goes before the projection, but not past the point where the plan limit itself is close.
function setHelpers(u: BuildUsage) {
  if (u.helpers === undefined) return null;
  const full = u.pct >= HELPER_TARGET_PCT || (u.weekPct !== null && u.weekPct >= BUILD_CAP_PCT);
  return full ? 0 : u.helpers;
}

export const buildHelpers = (u: BuildUsage | null | undefined, now = Date.now()) =>
  u && !u.solo ? (setHelpers(u) ?? Math.min(BUILD_HELPERS, helperCount({ ...u, mins: minsTo(u, now) }))) : 0;

// parts: the folder with each open task's own part of the spec and notes, place: this task's file there.
type OwnPart = { parts: string; place: number; open: OpenTask[] };

function usageBrief(u: BuildUsage, now: number, own?: OwnPart) {
  const mins = minsTo(u, now);
  const reset = u.resetsAt === null || mins === null ? '' : `, resets ${hhmm(u.resetsAt)} (${Math.round(mins)} min)`;
  const rate = u.solo
    ? 'no helper agents in build tasks'
    : u.perAgent === null
      ? `no measured rate yet, assuming ${DEFAULT_AGENT_RATE} pts/min per agent`
      : `about ${u.perAgent.toFixed(1)} pts/min per agent`;
  const week = u.weekPct === null ? '' : `, weekly ${u.weekPct}%`;
  const head = ` ${u.label ? `${u.label} ` : ''}5-hour usage ${u.pct}%${reset}, ${rate}${week}:`;
  const n = buildHelpers(u, now);
  const { first, handsOut } = sharing(n, own);
  if (!n || !first.length) return `${head} work alone, without helper agents.`;
  const part = own
    ? ` Tell it to read ${own.parts}/<N>.md for what its task needs, in place of the spec and the notes.`
    : '';
  const start = own ? ` Start now: ${first.map((t) => `task ${t}`).join(', ')}. ${clashList(own.open)}` : '';
  const yours = handsOut ? '' : ' Do your own task meanwhile, and take no second one yourself.';
  return `${head} keep up to ${n} helper${n > 1 ? 's' : ''} running. This number is settled, so do not ask /api/helpers.${start} There are no rounds: when a helper ends, bring in its work and at once start the next open task that shares no file with a running one${handsOut ? '' : ' or yours'}. Leave a task for later when it builds on an open one or needs the emulator while another uses it. For each task start one subagent in the background with the Agent tool and isolation "worktree" and a description that starts with "Task N:", N being the task's place in the spec's list, telling it to run \`git merge --ff-only <this branch's HEAD>\` first, do only that task, test it by the same rule and commit, without touching the spec.${part}${yours} Cherry-pick each helper's commit onto this branch, test the merged result, and tick its task with its lines in the notes. Never wait with sleep or a loop: end your turn when only helpers are left, and the next one that ends wakes you. When you tick more than one task, end your reply with a line "Task N: <commit hashes>" for each, before the ROUND line.`;
}

// Which tasks share a file, so the agent need not work it out from the spec.
function clashList(open: OpenTask[]) {
  const pairs = open.flatMap((t) => t.clashes.filter((c) => c.n > t.n).map((c) => `${t.n} and ${c.n} (${c.file})`));
  const unnamed = open.filter((t) => !t.named).map((t) => t.n);
  const apart = pairs.length
    ? `Never at the same time, for a shared file: ${pairs.join(', ')}.`
    : 'No open tasks share a file.';
  return unnamed.length ? `${apart} No files named, so judge from the text first: ${unnamed.join(', ')}.` : apart;
}

// The tasks helpers start with. From two helpers on the main agent builds nothing itself, unless its own task has to run alone.
function sharing(n: number, own?: OwnPart) {
  if (!own) return { first: n ? [0] : [], handsOut: false };
  const beside = startNow(own.open, [own.place], n);
  const handsOut = n > 1 && beside.length > 0;
  return { first: handsOut ? startNow(own.open, [], n) : beside, handsOut };
}

// The marker buildFlow reads a task's step from.
const STEP_MARKER =
  'While a task is worked on, by you or a helper, keep its spec line ending in the step it is on: " (in progress: build)", then test, evaluate and merge, or " (in progress: built)" while it waits for its test. When a check sends it back, add the round and what failed, as in " (in progress: build, round 2, 2 of 9 failed)".';

const UNCLEAR =
  'When a message from me can mean more than one thing, say in one line how you read it and ask, before you change anything for it.';

// AGENTS.md says this in the same words; build.test.ts compares them.
export const TEST_RULE =
  'When a change is done, run `bun run verify` once, and again only after a fix. Take one contact sheet if a screen changed. After a merge, run `bun run verify` on the merged result. The full check runs once at the end of a build and before a push.';

// Builds also run in repos that have no verify script.
export const TESTING = `${TEST_RULE} So do not run the full check in this task. In a repo without a verify script, run the checks its AGENTS.md or CLAUDE.md names for the files you changed instead.`;

export function taskBrief(
  spec: string,
  n: number,
  of: number,
  auto: boolean,
  usage?: BuildUsage | null,
  now = Date.now(),
  retry?: RetryWhy,
  own?: OwnPart,
) {
  const notes = notesPath(spec);
  const { handsOut } = sharing(buildHelpers(usage, now), own);
  const read = own
    ? `Read ${own.parts}/${own.place}.md, which holds what this task needs from the spec and the notes. If something is missing there, search ${spec} and ${notes} for it by name; do not read them whole. ${handsOut ? 'You hand out this task and the open ones after it, merge and check, and build none yourself' : 'Do only this task, the first unchecked one'}`
    : `Read ${spec} and ${notes} if it exists, then do only the first unchecked task`;
  const stuck = auto
    ? 'If you cannot finish it, change its box to [~] with the reason after the task, add that to the notes, and finish with ROUND: blocked.'
    : 'If you cannot finish it or need a decision from me, say what you need and finish with ROUND: blocked or ROUND: question.';
  return `Build run, task ${n} of ${of}. ${retry ? `${retryNote(retry)} ` : ''}${read}: ${handsOut ? 'helpers make the changes, test them and commit' : 'make the change, test it, and commit'} without pushing. ${TESTING} Give every command that can hang (network, scripts, SDK queries) a time limit of 2 minutes or less. ${STEP_MARKER} Then tick ${handsOut ? "each merged task's" : 'its'} box in the spec, without that marker, and add a section to ${notes} that starts with "## Task ${handsOut ? 'N' : (own?.place ?? n)}: <name> (<its requirements>), <commits>" and has 2 to 4 short lines: what changed, and what a later task needs to know, with that task's number or requirement. ${UNCLEAR} ${stuck}${usage ? usageBrief(usage, now, own) : ''}`;
}

export const moreBrief = (spec: string, until: number) =>
  `Build run: every task in ${spec} is done and there is time until ${hhmm(until)}. Read the spec's goal and ${notesPath(spec)}, check what was built, and find more work that serves the goal: bugs, rough edges, missing pieces, next steps. Add 1 to 3 new "- [ ]" tasks at the end of the Tasks section and stop without building them. If nothing worthwhile is left, add none and say so.`;

// Sent once, in the context of the task, when a box was ticked and no commit was made.
export const proofBrief = (tasks: { n: number; text: string }[]) =>
  `Build run: you ticked ${tasks.map((t) => `task ${t.n} ("${t.text}")`).join(' and ')}, but there is no new commit to show for ${tasks.length === 1 ? 'it' : 'them'}. Reply with one line per task, "Task ${tasks[0].n}: <commit hash>" when the work is committed elsewhere, or "Task ${tasks[0].n}: <why none was needed>", such as a task that only measures. If the work is done but not committed, commit it first. If a task is not done, remove its tick. Start nothing else.`;

// How long a permission or question of a build without approval waits for you.
export const UNANSWERED_MINUTES = 30;
export const UNANSWERED = `Nobody answered within ${UNANSWERED_MINUTES} minutes, so this was refused. Do not do the same thing another way. Go on with the parts of the task that do not need it. If the task cannot be done without the answer, set it aside: change its box to [~] with the reason after the task, and add that to the notes.`;

export const TASK_UNANSWERED = `Nobody answered within ${UNANSWERED_MINUTES} minutes, so this was refused. Do not do the same thing another way. Go on with the parts of the task that do not need it. If the task cannot be done without the answer, call task_blocked.`;

export const ALL_DONE = 'all tasks done';

export type BuildStep =
  | { kind: 'task' }
  | { kind: 'more' }
  | { kind: 'recap'; why: string }
  | { kind: 'pause'; why: string };

export const CHECKING = 'Final check and review';
export const PAUSED_BY_YOU = 'Paused by you';
export const BLOCKED = 'Needs you: a task is blocked';
export const APPROVE = 'Approve the spec: Build all';
export const FAILED = 'The last turn failed';
export const STALLED = 'Needs you: the task stalled twice';
// A task sent this many times in a row with its box still unticked pauses the run.
export const MAX_SENDS = 3;
export const REPEATED = `Needs you: a task was sent ${MAX_SENDS} times and is not done`;
// Why a task is sent again.
export type RetryWhy = 'failed' | 'limit' | 'restart' | 'stall' | 'exit' | 'unfinished' | 'stopped';
const RETRY_NOTE: Record<RetryWhy, string> = {
  failed: 'The last try at this task ended in an error.',
  limit: 'The last try at this task stopped at the usage limit.',
  restart: 'Mekk restarted before this task was done.',
  stall:
    'The last try at this task showed no activity for 8 minutes and was stopped. Put a time limit of 2 minutes or less on anything that can hang.',
  exit: 'The agent process ended during the last try at this task.',
  unfinished: 'The last try at this task ended without its box ticked.',
  stopped: 'The user stopped the last try at this task.',
};
export const retryNote = (why: RetryWhy) =>
  `${RETRY_NOTE[why]} Look at uncommitted changes and at helper worktrees first. They may be unfinished work from the last try, or belong to someone else. Continue your own, and do not discard what you did not make.`;
// Sent in the same context, where the agent still knows its last step.
export const continueBrief = (why: RetryWhy) =>
  `${retryNote(why)} Then go on from your last step, or say the task is blocked and why.`;
// Sent when a helper ended and the agent did not start a turn for it by itself.
export const helperEnded = (names: string[], left: number) =>
  `${names.length > 1 ? 'Helpers' : 'Helper'} ended: ${names.join(', ')}. ${left ? `${plural(left, 'helper')} still ${left > 1 ? 'run' : 'runs'}. ` : ''}Look at the result, bring in what is done and go on with the task. End your turn when only helpers are left to wait for: the next one that ends wakes you.`;
// Sent once when helpers still run and the build may start no more, or may use another number of them.
export const helperLimit = (n: number, why: string) =>
  n
    ? `${why}: keep up to ${plural(n, 'helper')} running from now on. Start more if a task is free, and stop none that runs.`
    : `${why}: start no more helpers and no more tasks. Bring in the ones that run as they end, then end your turn.`;
// Pauses that wait for your answer.
export const ANSWERED = [BLOCKED, FAILED, STALLED, REPEATED];
export const WAITING_RESET = 'Waiting for the 5-hour reset';
export const RETRYING = 'Retrying';
// The waits before a task goes again after a failure that passes by itself, such as a lost connection.
export const RETRY_MINUTES = [1, 5, 15];
// Pauses that end by themselves at the run's nextAt.
export const endsByItself = (why: string) => why.startsWith(WAITING_RESET) || why.startsWith(RETRYING);

export function nextStep(o: {
  pausing: boolean;
  asked: boolean;
  failed: boolean;
  auto: boolean;
  open: number;
  until: number | null;
  idle: number;
  weekPct: number | null;
  now: number;
}): BuildStep {
  if (o.pausing) return { kind: 'pause', why: PAUSED_BY_YOU };
  if (o.failed) return { kind: 'pause', why: FAILED };
  if (o.asked && !o.auto) return { kind: 'pause', why: BLOCKED };
  if (o.weekPct !== null && o.weekPct >= BUILD_CAP_PCT)
    return { kind: 'recap', why: `weekly usage reached ${o.weekPct}%` };
  if (o.until !== null && o.now >= o.until) return { kind: 'recap', why: `reached ${hhmm(o.until)}` };
  if (o.open > 0) return { kind: 'task' };
  if (o.until !== null && o.idle < 2) return { kind: 'more' };
  return { kind: 'recap', why: ALL_DONE };
}
