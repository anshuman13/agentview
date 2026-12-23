import { hhmm } from '../../../../../shared/build/build.js';
import { sharedFile } from '../../../../../shared/build/specTasks.js';
import { plural } from '../../../../../shared/util.js';
import { endTry, liveTry, note, taskOf, type Draft } from './draft.js';
import type { Build, EngineTask, ResumeWhy } from './types.js';

const RESUMED: Record<ResumeWhy, string> = {
  limit: 'The usage limit has reset',
  crash: 'Its agent or connection was lost',
  restart: 'Mekk restarted',
  stall: 'It showed no activity',
  paused: 'The build goes on after your pause',
  message: 'There is a message for it',
};

// A task keeps its place and its files until it is merged.
const underway = (t: EngineTask) => t.step === 'build' || t.step === 'ready';

// A search for more work goes again this many times when it finds none.
const MAX_DRY = 2;

// The stop time is reached.
export const late = ({ b, at }: Draft) => b.until !== undefined && b.until <= at;

const held = (b: Build) => Boolean(b.hold || b.restarting);

// What the state asks for after any event: agents to start, resume or talk to, and the next step of the merge.
export function schedule(d: Draft) {
  const { b } = d;
  if (b.hold && b.hold <= d.at) b.hold = undefined;
  if (b.status !== 'running' && b.status !== 'pausing') return;
  runLane(d);
  for (const t of b.tasks) if (t.step === 'build') keepGoing(d, t);
  if (!held(b)) fill(d);
  settle(d);
  askToWake(d);
}

function runLane(d: Draft) {
  const { b } = d;
  if (!b.lane && b.queue.length) {
    const n = b.queue.shift() as number;
    b.lane = { task: n, step: taskOf(d, n)?.commits.length ? 'merge' : 'save', sent: false };
  }
  const { lane } = b;
  const t = lane && taskOf(d, lane.task);
  if (!lane || !t || lane.sent) return;
  lane.sent = true;
  if (lane.step === 'save') {
    d.commands.push({ kind: 'save', task: t.n, summary: t.summary ?? '', works: t.works, commits: t.commits });
    return;
  }
  d.commands.push({ kind: lane.step, task: t.n });
  if (lane.step === 'merge') note(d, `Merging task ${t.n}`, 'Its agent reported it done', t.n);
  else note(d, `Checking task ${t.n}`, 'It is merged, and the check runs now', t.n);
}

function keepGoing(d: Draft, t: EngineTask) {
  const live = liveTry(t);
  if (t.agent === 'on' && live) {
    // As one message: with two, the agent could act on the first without having read the second.
    const unsent = t.owed.filter((s) => !s.sent);
    for (const s of unsent) s.sent = true;
    if (unsent.length) d.commands.push({ kind: 'say', task: t.n, try: live.n, say: unsent.map((s) => ({ ...s })) });
  } else if (t.agent === 'off' && !held(d.b) && (t.waitUntil ?? 0) <= d.at) launch(d, t);
}

// Starts or resumes the task's agent. Only a task without a session to go back to gets a new try, and with it the brief.
function launch(d: Draft, t: EngineTask) {
  if (t.agent !== 'off') throw new Error(`task ${t.n} already has an agent`);
  const live = liveTry(t);
  const why = t.resume ?? 'message';
  t.step = 'build';
  t.agent = 'on';
  t.resume = t.waitUntil = t.held = undefined;
  for (const s of t.owed) s.sent = true;
  const say = t.owed.map((s) => ({ ...s }));
  if (live?.session) {
    d.commands.push({ kind: 'resume', task: t.n, try: live.n, session: live.session, why, say });
    note(d, `Resumed task ${t.n}`, RESUMED[why], t.n);
    return;
  }
  endTry(d, t, 'lost');
  const n = t.tries.length + 1;
  t.tries.push({ n, start: d.at });
  d.commands.push({ kind: 'start', task: t.n, try: n, say });
  note(d, `Started task ${t.n}`, n === 1 ? `${plural(d.b.atOnce, 'task')} at once` : startedAgain(t), t.n);
}

const startedAgain = (t: EngineTask) =>
  t.tries.at(-2)?.result === 'replaced' ? 'You pressed Start over' : 'Its last session could not be resumed';

// Fills the free places. A task that already has a session goes before a new one, and still goes on before a pause.
function fill(d: Draft) {
  const open = d.b.tasks.filter((t) => t.step === 'open' && t.agent !== 'stopping');
  const unstarted = d.b.status === 'pausing' || late(d) ? [] : open.filter((t) => !liveTry(t));
  const places = Math.min(d.b.atOnce, d.b.room ?? d.b.atOnce);
  for (const t of [...open.filter(liveTry), ...unstarted]) {
    if (d.b.tasks.filter(underway).length >= places) return;
    const why = clash(d, t);
    if (why) {
      if (why !== t.held) note(d, `Task ${t.n} waits`, why, t.n);
      t.held = why;
    } else if (t.agent === 'on') {
      t.step = 'build';
      t.held = undefined;
      keepGoing(d, t);
    } else launch(d, t);
  }
}

// Why the task cannot run yet: a task it comes after is not done, or it cannot run beside those that build or are not
// merged yet. One that names no files runs alone.
function clash(d: Draft, t: EngineTask) {
  const first = t.after?.find((n) => taskOf(d, n)?.step !== 'done');
  if (first) return `It comes after task ${first}`;
  for (const o of d.b.tasks) {
    if (o.n === t.n || !underway(o)) continue;
    if (!t.files.length) return `It names no files, so it runs alone, after task ${o.n}`;
    if (!o.files.length) return `Task ${o.n} names no files, so it runs alone`;
    const file = sharedFile(t.files, o.files);
    if (file) return `Shares ${file} with task ${o.n}`;
  }
  return null;
}

// Why the build has nothing left to do now that nothing runs, or null when it waits.
function over(d: Draft) {
  const { b } = d;
  if (b.tasks.every((t) => t.step === 'done')) return 'Every task is done';
  if (held(b) || b.status !== 'running' || b.tasks.some((t) => t.agent !== 'off' && t.step === 'open')) return null;
  if (late(d) && !b.tasks.some((t) => t.step === 'open' && liveTry(t))) return `It is ${hhmm(b.until as number)}`;
  return b.auto ? 'Nothing else can go on without you' : null;
}

function settle(d: Draft) {
  const { b } = d;
  if (b.lane || b.looking || b.tasks.some(underway)) return;
  const why = over(d);
  if (why && b.status === 'running' && b.until && !late(d) && (b.dry ?? 0) < MAX_DRY) {
    b.looking = true;
    d.commands.push({ kind: 'look' });
  } else if (why) {
    b.status = 'done';
    note(d, 'Finished', why);
    d.commands.push({ kind: 'finish' });
  } else if (b.status === 'pausing') {
    b.status = 'paused';
    note(d, 'Paused', 'The tasks that ran are done');
  }
}

function askToWake(d: Draft) {
  const { b } = d;
  const waits = b.tasks.flatMap((t) => (t.step === 'build' && t.waitUntil ? [t.waitUntil] : []));
  // With nothing underway only the stop time is left to come.
  const stop = b.status === 'running' && b.until && !b.tasks.some(underway) ? [b.until] : [];
  const times = [...waits, ...(b.hold ? [b.hold] : []), ...stop].filter((x) => x > d.at);
  const until = times.length ? Math.min(...times) : undefined;
  if (until && until !== b.wake) {
    d.commands.push({ kind: 'wait', until });
    const why = b.hold === until ? 'Usage limit' : 'Before trying again';
    if (until !== b.until) note(d, `Waiting until ${hhmm(until)}`, why);
  }
  b.wake = until;
}
