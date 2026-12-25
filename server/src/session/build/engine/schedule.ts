import { hhmm } from '../../../../../shared/build/build.js';
import { sharedFile } from '../../../../../shared/build/specTasks.js';
import { plural } from '../../../../../shared/util.js';
import {
  asking,
  cappedAt,
  closing,
  endTry,
  everyTask,
  late,
  liveTry,
  nameOf,
  note,
  stuck,
  taskOf,
  titleOf,
  underway,
  weekFull,
  type Draft,
} from './draft.js';
import { openStep, recapStep } from './end.js';
import { dueStep, isBuilt, isDone, madeOf, mayAfterStop, turnOf, type Next } from './features.js';
import type { Build, EngineTask, ResumeWhy } from './types.js';

const RESUMED: Record<ResumeWhy, string> = {
  limit: 'The usage limit has reset',
  crash: 'Its agent or connection was lost',
  restart: 'Mekk restarted',
  stall: 'It showed no activity',
  paused: 'The build goes on after your pause',
  message: 'There is a message for it',
};

// How long a search that failed waits before the next one.
const SEARCH_AGAIN_MS = 15 * 60_000;

const held = (b: Build) => Boolean(b.hold || b.restarting);

// What the state asks for after any event: agents to start, resume or talk to, and the next step of the merge.
export function schedule(d: Draft) {
  const { b } = d;
  addToSpec(d);
  if (b.hold && b.hold <= d.at) b.hold = undefined;
  if (b.status !== 'running' && b.status !== 'pausing') return;
  runLane(d);
  for (const t of everyTask(b)) if (t.step === 'build') keepGoing(d, t);
  if (!held(b)) fill(d);
  settle(d);
  markDone(d);
  askToWake(d);
}

// A build at the weekly cap ends without the reviews.
function markDone({ b, at }: Draft) {
  for (const f of b.features)
    if (!f.doneAt && madeOf(b, f).length && (isDone(b, f) || (b.status === 'done' && isBuilt(b, f)))) f.doneAt = at;
}

function addToSpec(d: Draft) {
  const items = d.b.adding?.filter((a) => !a.sent) ?? [];
  if (!items.length || d.b.status === 'stopped') return;
  for (const a of items) a.sent = true;
  d.commands.push({ kind: 'add', items: structuredClone(items) });
}

function firstLaneStep(t?: EngineTask) {
  if (t?.kind) return 'check';
  return t?.commits.length ? 'merge' : 'save';
}

// A review or recap reads the build's own folder, so nothing is merged there meanwhile. One that asks you lets it go on.
const reads = (b: Build) => b.steps?.some((t) => t.step === 'build' && t.kind !== 'look' && !asking(t));

function runLane(d: Draft) {
  const { b } = d;
  if (!b.lane && b.queue.length && !reads(b)) {
    const n = b.queue.shift() as number;
    b.lane = { task: n, step: firstLaneStep(taskOf(d, n)), sent: false };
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
  else note(d, 'Running the check', b.check.command ?? '', t.n);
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
  if (t.agent !== 'off') throw new Error(`${nameOf(t)} already has an agent`);
  const live = liveTry(t);
  const why = t.resume ?? 'message';
  t.step = 'build';
  t.agent = 'on';
  t.resume = t.waitUntil = t.held = undefined;
  for (const s of t.owed) s.sent = true;
  const say = t.owed.map((s) => ({ ...s }));
  if (live?.session) {
    d.commands.push({ kind: 'resume', task: t.n, try: live.n, session: live.session, why, say });
    note(d, `Resumed ${nameOf(t)}`, RESUMED[why], t.n);
    return;
  }
  endTry(d, t, 'lost');
  const n = t.tries.length + 1;
  // Only its first try: one that is lost or started over gets a new chat.
  const chat = n === 1 ? lastChat(d.b, t.chat) : undefined;
  t.tries.push({ n, start: d.at });
  d.commands.push({ kind: 'start', task: t.n, try: n, say, ...(chat && { chat }) });
  const name = d.b.features.find((f) => f.id === t.feature)?.name;
  const merged = t.kind === 'look' ? 'Your features are built or wait for you' : `${name || 'Every task'} is merged`;
  const first = t.kind ? merged : `${plural(d.b.atOnce, 'task')} at once`;
  note(d, `Started ${nameOf(t)}`, n === 1 ? first : startedAgain(t), t.n);
}

// The session a task ended in, or the last of its fixes that went on from there.
const lastChat = (b: Build, n?: number) =>
  b.tasks.flatMap((t) => (n && (t.n === n || t.chat === n) && t.tries.at(-1)?.session) || []).at(-1);

const startedAgain = (t: EngineTask) =>
  t.tries.at(-2)?.result === 'replaced' ? 'You pressed Start over' : 'Its last session could not be resumed';

// The tasks that may start now, in their order.
function mayStart(d: Draft) {
  if (d.b.status === 'pausing' || weekFull(d.b)) return [];
  return late(d) ? mayAfterStop(d.b) : turnOf(d.b).may;
}

// Fills the free places, from the feature whose turn it is. A task that already has a session goes before a new one, and
// still goes on before a pause.
function fill(d: Draft) {
  const open = d.b.tasks.filter((t) => t.step === 'open' && t.agent !== 'stopping');
  const unstarted = mayStart(d).flatMap((n) => open.find((t) => t.n === n && !liveTry(t)) ?? []);
  const places = Math.min(d.b.atOnce, d.b.room ?? d.b.atOnce);
  for (const t of [...open.filter(liveTry), ...unstarted]) {
    if (d.b.tasks.filter((o) => underway(o) && !asking(o)).length >= places) return;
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
  // A search changes nothing, so work you gave an answer for goes on beside it.
  const step = d.b.steps?.find((o) => underway(o) && !asking(o) && o.kind !== 'look');
  if (step) return `${titleOf(step)} runs first`;
  const first = t.after?.find((n) => taskOf(d, n)?.step !== 'done');
  if (first) return `It comes after task ${first}${taskOf(d, first)?.step === 'aside' ? ', which is set aside' : ''}`;
  for (const o of d.b.tasks) {
    const why = o.n !== t.n && underway(o) && besideWhy(t, o);
    if (why) return why;
  }
  return null;
}

// Why the task cannot run beside this one.
function besideWhy(t: EngineTask, o: EngineTask) {
  if (t.chat && (t.chat === o.chat || t.chat === o.n)) return `Goes on in the chat of task ${o.n}`;
  const file = sharedFile(t.files, o.files);
  if (file) return `Shares ${file} with task ${o.n}`;
  // It can wait for hours, so only a file they both name counts.
  if (asking(o)) return null;
  if (!t.files.length) return `It names no files, so it runs alone, after task ${o.n}`;
  return o.files.length ? null : `Task ${o.n} names no files, so it runs alone`;
}

// Why the build has nothing left to do now that nothing runs, or null when it waits.
function over(d: Draft) {
  const { b } = d;
  // A permission waits for you, also after the stop time.
  if (everyTask(b).some(asking)) return null;
  const aside = b.tasks.filter((t) => t.step === 'aside');
  if (b.tasks.every((t) => t.step === 'done' || t.step === 'aside' || stuck(b, t)))
    return aside.length
      ? `Every other task is done, and you set ${plural(aside.length, 'task')} aside`
      : 'Every task is done';
  if (held(b) || b.status !== 'running' || b.tasks.some((t) => t.agent !== 'off' && t.step === 'open')) return null;
  if (closing(d) && !mayStart(d).length && !b.tasks.some((t) => t.step === 'open' && liveTry(t)))
    return weekFull(b) ? cappedAt(b.week as number) : `It is ${hhmm(b.until as number)}`;
  return b.auto ? 'Nothing else can go on without you' : null;
}

// Your own features are built or wait for you, and there is time to find more. Nothing goes on past a paused one.
const looksForMore = (d: Draft) =>
  d.b.status === 'running' &&
  Boolean(d.b.until && d.b.more) &&
  !closing(d) &&
  !turnOf(d.b).at &&
  !d.b.steps?.some((t) => t.kind === 'look' && t.step !== 'done') &&
  !d.b.tasks.some((t) => t.step === 'open' && t.agent !== 'off');

// When the next search may start, while the last one failed a moment ago.
function searchesAt(d: Draft) {
  if (!looksForMore(d)) return undefined;
  const last = d.b.steps?.filter((t) => t.kind === 'look').at(-1);
  const at = last?.out?.problem ? (last.tries.at(-1)?.end ?? 0) + SEARCH_AGAIN_MS : 0;
  return at > d.at ? at : undefined;
}

// The weekly usage, when it leaves a task undone or a feature without its check or review.
function cutAt(b: Build) {
  if (!weekFull(b)) return undefined;
  const task = b.tasks.some((t) => t.step !== 'done' && !stuck(b, t));
  return task || dueStep(b, true) ? b.week : undefined;
}

function begin(d: Draft, next: Next) {
  const t = openStep(d, next);
  if (t.kind === 'check') runLane(d);
  else launch(d, t);
}

// The build is at a feature you paused. A question of an earlier one goes first, so an answer to it still goes on.
function stopsHere(d: Draft) {
  const { at } = turnOf(d.b);
  if (!at?.paused || everyTask(d.b).some((t) => asking(t) || (!d.b.auto && t.step === 'blocked'))) return false;
  d.b.status = 'paused';
  note(d, 'Paused', `You paused ${at.name || 'it'}`);
  return true;
}

// The check or review to start now, and why the build is over when no feature waits for one. What a build that ends could
// not finish is looked at too. At the weekly cap there is none.
function comesNext(d: Draft) {
  const full = weekFull(d.b);
  const built = full ? null : dueStep(d.b);
  if (built) return { step: built, why: null };
  const why = over(d);
  return { step: why && !full ? dueStep(d.b, true) : null, why };
}

// Something runs or is about to, or a check waits for you. A pause waits for a permission too.
const busy = (b: Build) =>
  Boolean(b.lane || b.adding?.length) ||
  everyTask(b).some((t) => underway(t) && (b.status === 'pausing' || !asking(t))) ||
  Boolean(b.steps?.some((t) => t.step === 'blocked'));

// What comes when every feature is checked: another search, or the recap of a build that is over.
function lastStep(d: Draft, why: string | null): Next | null {
  if (looksForMore(d)) return { kind: 'look' };
  return why ? recapStep(d.b) : null;
}

function settle(d: Draft) {
  const { b } = d;
  if (busy(b) || stopsHere(d)) return;
  const { step, why } = comesNext(d);
  if (!step && searchesAt(d)) return;
  // Set before the recap starts, whose agent is told why too.
  b.capped = why ? cutAt(b) : undefined;
  const next = step ?? lastStep(d, why);
  if (why && !next) {
    b.status = 'done';
    note(d, 'Finished', b.capped ? cappedAt(b.capped) : why);
    d.commands.push({ kind: 'finish' });
  } else if (b.status === 'pausing') {
    b.status = 'paused';
    note(d, 'Paused', 'The tasks that ran are done');
  } else if (next && !held(b)) begin(d, next);
}

function askToWake(d: Draft) {
  const { b } = d;
  const waits = everyTask(b).flatMap((t) => (t.step === 'build' && t.waitUntil ? [t.waitUntil] : []));
  // With nothing underway only the stop time is left to come.
  const stop = b.status === 'running' && b.until && !everyTask(b).some(underway) ? [b.until] : [];
  const search = searchesAt(d);
  const times = [...waits, ...(search ? [search] : []), ...(b.hold ? [b.hold] : []), ...stop].filter((x) => x > d.at);
  const until = times.length ? Math.min(...times) : undefined;
  if (until && until !== b.wake) {
    d.commands.push({ kind: 'wait', until });
    const why = b.hold === until ? 'Usage limit' : 'Before trying again';
    if (until !== b.until) note(d, `Waiting until ${hhmm(until)}`, why);
  }
  b.wake = until;
}
