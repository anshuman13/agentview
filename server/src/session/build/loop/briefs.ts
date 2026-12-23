import { LIST_SCREENS, LIST_THEN, approvedDesign } from './designBriefs.js';
import {
  BLOCKED,
  BUILD_CAP_PCT,
  type BuildUsage,
  DEFAULT_AGENT_RATE,
  FAILED,
  PAUSED_BY_YOU,
  type RetryWhy,
  TESTING,
  UNANSWERED_MINUTES,
  buildHelpers,
  hhmm,
  minsTo,
  notesPath,
} from '../../../../../shared/build/build.js';
import type { ScreenVersion } from '../../../../../shared/build/design.js';
import { specPrompt } from '../../../../../shared/build/specTasks.js';
import { type OpenTask, startNow } from '../../../../../shared/build/taskPart.js';
import { plural } from '../../../../../shared/util.js';

export const buildSpecPrompt = (request: string) =>
  `${specPrompt(request)}\n\nStart the spec with a "Goal:" line saying what done looks like, and after it a line "Final check: \`<command>\`" with the one command that runs all of this repo's checks. It runs once when every task is done, together with a review of the whole diff; write "Final check: skip" when the build is one small task. Merge like changes into one task: the same change on desktop and Android, or the same split, move or rename across several files, is one task, and code two places share goes into one shared module in the task that first needs it. Each task runs in a fresh context, so fewer, fuller tasks cost less than many tiny ones.`;

// The first turn of a build: the list of screens, and in the same turn the spec when none of them needs a design.
export const buildStartPrompt = (request: string) => `${LIST_SCREENS} ${LIST_THEN}\n\n${buildSpecPrompt(request)}`;

// The spec turn after the design step.
export const designedSpecPrompt = (request: string, slug: string, approved: ScreenVersion[]) =>
  `${approvedDesign(slug, approved)}\n\n${buildSpecPrompt(request)}`;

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

export const UNANSWERED = `Nobody answered within ${UNANSWERED_MINUTES} minutes, so this was refused. Do not do the same thing another way. Go on with the parts of the task that do not need it. If the task cannot be done without the answer, set it aside: change its box to [~] with the reason after the task, and add that to the notes.`;

export const ALL_DONE = 'all tasks done';

export type BuildStep =
  | { kind: 'task' }
  | { kind: 'more' }
  | { kind: 'recap'; why: string }
  | { kind: 'pause'; why: string };

export const CHECKING = 'Final check and review';

// A task sent this many times in a row with its box still unticked pauses the run.
export const MAX_SENDS = 3;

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
