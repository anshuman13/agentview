import { hhmm, RETRY_MINUTES } from '../../../../../shared/build/build.js';
import { plural } from '../../../../../shared/util.js';
import {
  agentGone,
  askedNow,
  endTry,
  everyTask,
  fresh,
  gaveUp,
  late,
  liveTry,
  nameOf,
  newTask,
  note,
  owe,
  stopAgent,
  taskOf,
  titleOf,
  type Draft,
} from './draft.js';
import { block, endStep, fixAgain, goBack, leavePlan, pushTask, screensChanged } from './end.js';
import { freeId, hasStarted, isDone, LATER, turnOf } from './features.js';
import { noteNight } from './night.js';
import { changedNothing } from './problems.js';
import { schedule } from './schedule.js';
import {
  ASKS,
  type Adding,
  type Build,
  type BuildEvent,
  type Command,
  type EngineFeature,
  type EngineScreen,
  type EngineTask,
  type Needs,
  type NewTask,
} from './types.js';

// A task whose merge or check failed this many times needs you.
const MAX_FAILS = 3;
const FINISH = 'You stopped without calling task_done or task_blocked. Finish the task, or say what blocks you.';
const AGAIN = 'The user wants you to try this task again. Find out why it failed before you go on.';
const FINISH_STEP = (kind: string) => `You stopped without calling ${kind}_done. Finish the work and call it.`;

type Kind = BuildEvent['kind'];
type Of<K extends Kind> = Extract<BuildEvent, { kind: K }>;

// A task keeps its place in the spec, so one that is already ticked or set aside there is passed as over.
// Without features the tasks are one without a name.
export const newBuild = (
  tasks: (NewTask & { over?: boolean })[],
  atOnce: number,
  check?: string,
  features: EngineFeature[] = [{ id: LATER, name: '', tasks: tasks.map((_, i) => i + 1) }],
): Build => ({
  status: 'running',
  atOnce,
  check: { command: check, line: check },
  tasks: tasks.map((t, i) => ({ ...newTask(i + 1, t), ...(t.over && { step: 'done' as const }) })),
  features,
  queue: [],
  says: 0,
  history: [],
});

// The build engine: the state and an event give the new state and what to do. It reads nothing and holds no timers.
// The runner saves the state before it carries out a command.
export function step(build: Build, event: BuildEvent): { build: Build; commands: Command[] } {
  const d: Draft = { b: structuredClone(build), at: event.at, commands: [] };
  if (event.room !== undefined) d.b.room = event.room;
  if (event.week !== undefined) d.b.week = event.week;
  (on[event.kind] as (d: Draft, e: BuildEvent) => void)(d, event);
  schedule(d);
  noteNight(build, d);
  return { build: d.b, commands: d.commands };
}

// The task an agent's event is about, when it comes from the task's live try.
function mine(d: Draft, e: { task?: number; try?: number }) {
  const t = e.task === undefined ? undefined : taskOf(d, e.task);
  return t && e.try !== undefined && liveTry(t)?.n === e.try ? t : undefined;
}

// Back to its agent, which still knows its work. It takes the next free place.
function sendBack(d: Draft, t: EngineTask) {
  d.b.queue = d.b.queue.filter((n) => n !== t.n);
  if (d.b.lane?.task === t.n) d.b.lane = undefined;
  t.step = 'open';
  t.nudged = false;
}

// Only the first line goes in the history; the agent also gets the output below it.
function failed(d: Draft, t: EngineTask, e: { detail: string; yours?: boolean }) {
  const text = `The merge failed: ${e.detail}`;
  const [first] = text.split('\n');
  sendBack(d, t);
  if (e.yours) {
    owe(
      d,
      t,
      'engine',
      `Not merged yet. ${text}\nThe user has answered. When nothing is left to do, call task_done again.`,
    );
    return block(d, t, { text: first });
  }
  t.fails++;
  owe(d, t, 'engine', `${text}\nFix it and call task_done again.`);
  if (t.fails >= MAX_FAILS) return block(d, t, { text: `${first} (${t.fails} times)` });
  note(d, `Sent task ${t.n} back to its agent`, first, t.n);
}

function tick(t: EngineTask, place: number, { summary, works }: { summary: string; works?: string }) {
  if (t.ticked?.includes(place)) return;
  t.ticked = [...(t.ticked ?? []), place];
  t.said = [...(t.said ?? []), summary];
  t.works = works ?? t.works;
}

const named = (command?: string) => (command ? `\`${command}\`` : 'no check');

// The first answer runs the command the spec names, the second keeps to what was approved.
function changedCheck(b: Build, line?: string): Needs {
  if (!b.check.command && line)
    return {
      text: 'May the build run this check command on finished work?',
      example: `The spec names ${named(line)}, and you have not approved it.`,
      command: line,
      answers: [
        { text: 'Run it', result: `After each task and feature the build runs ${named(line)}` },
        { text: 'Run no check', result: 'Features are built without a check' },
      ],
    };
  return {
    text: "The build's check command has changed. Which one may it run?",
    example: `You approved ${named(b.check.command)}, and the spec now says ${named(line)}.`,
    ...(line && { command: line }),
    answers: [
      { text: 'The new one', result: `After each task and feature the build runs ${named(line)}` },
      { text: 'The approved one', result: `The build still runs ${named(b.check.command)}` },
    ],
  };
}

const asideWhy = (t: EngineTask) => (t.needs ? `waits for an answer: ${t.needs.text}` : 'set aside');

function checked(d: Draft, t: EngineTask, e: { ok: boolean; detail: string; yours?: boolean }) {
  const [detail, ...output] = e.detail.split('\n');
  d.b.lane = undefined;
  if (e.yours) return block(d, t, { text: detail });
  if (!d.b.check.command) return endStep(d, t, { result: 'none', problem: 'There is no check command' });
  endStep(d, t, { result: e.ok ? 'passed' : 'failed' }, [], output.join('\n'));
}

// The result the lane waits for. Anything else is late or doubled.
const inLane = (d: Draft, task: number, at: 'merge' | 'check' | 'save') =>
  d.b.lane?.task === task && d.b.lane.step === at && d.b.lane.sent ? taskOf(d, task) : undefined;

// An ended build goes on when you give it work. After its stop time it builds only that.
function reopen(d: Draft) {
  if (d.b.status !== 'done') return;
  d.b.status = 'running';
  d.b.capped = undefined;
}

function leaveOut(d: Draft, t: EngineTask) {
  if (d.b.lane?.task === t.n) return note(d, `Did not set task ${t.n} aside`, 'Its work is merged right now', t.n);
  const why = asideWhy(t);
  stopAgent(d, t);
  sendBack(d, t);
  t.step = 'aside';
  t.resume = t.waitUntil = undefined;
  for (const s of d.b.screens ?? []) if (s.back?.task === t.n) s.back = undefined;
  note(d, `Set task ${t.n} aside`, 'You asked for it', t.n);
  d.commands.push({ kind: 'aside', task: t.n, why });
}

// A task you set aside is open again in the spec too.
function takeBack(d: Draft, t: EngineTask) {
  if (t.step === 'aside') d.commands.push({ kind: 'aside', task: t.n });
}

// The check waited for you to clear something, and runs again.
function checkAgain(d: Draft, t: EngineTask) {
  t.step = 'ready';
  t.needs = undefined;
  d.b.queue.push(t.n);
  note(d, 'Runs the check again', 'You answered it', t.n);
}

function tell(d: Draft, e: { task: number; text: string }) {
  const t = taskOf(d, e.task);
  if (!t) return;
  if (t.kind) return t.step === 'blocked' ? checkAgain(d, t) : undefined;
  const waits = t.step === 'blocked' || t.step === 'aside';
  if (waits) reopen(d);
  if (d.b.status === 'stopped' || t.step === 'done' || (d.b.lane?.task === t.n && d.b.lane.step === 'save'))
    return note(d, `Your message did not reach task ${t.n}`, 'It is already over', t.n);
  owe(d, t, 'you', e.text);
  fresh(t);
  note(d, `Passed your message to task ${t.n}`, 'You wrote to it', t.n);
  if (waits) {
    takeBack(d, t);
    Object.assign(t, askedNow(d), { step: 'open', needs: undefined });
  } else if (d.b.queue.includes(t.n)) sendBack(d, t);
}

const screenOf = (d: Draft, id: string): EngineScreen | undefined => d.b.screens?.find((s) => s.id === id);

// A task that is in the spec now, and what asked for it: a check or review, a screen that goes back, or someone who wrote
// it there.
function asked(d: Draft, task: NewTask, item?: Adding) {
  const s = item && 'screen' in item ? screenOf(d, item.screen) : undefined;
  const t = pushTask(
    d,
    task,
    d.b.features.find((f) => f.id === item?.feature),
  );
  const bySearch = item && 'found' in item;
  if (item && !bySearch) t.fix = true;
  if (item?.chat) t.chat = item.chat;
  if (item?.afterStop) t.afterStop = true;
  if (s?.back) {
    t.back = s.id;
    s.back.task = t.n;
    if (!s.tasks.includes(t.n)) s.tasks.push(t.n);
  }
  const by = bySearch ? 'The search found it' : 'The check or the review found it';
  const found = item ? by : 'The spec has it';
  note(d, `Added task ${t.n}`, s ? `${s.name} goes back` : found, t.n);
}

const on: { [K in Kind]: (d: Draft, e: Of<K>) => void } = {
  begin(d) {
    d.b.status = 'running';
    if (d.b.until) d.b.night ??= [];
    note(d, 'Started the build', plural(d.b.tasks.filter((t) => t.step !== 'done').length, 'task'));
  },

  time(d) {
    d.b.wake = undefined;
  },

  agent_started(d, e) {
    const t = taskOf(d, e.task);
    const last = t?.tries.at(-1);
    const known = last?.n === e.try && t?.agent !== 'off' && (!last.session || last.session === e.session);
    if (last && known) {
      last.session = e.session;
      return;
    }
    d.commands.push({ kind: 'stop', task: e.task, try: e.try, session: e.session });
    note(d, `Refused a second agent for ${t ? nameOf(t) : `task ${e.task}`}`, 'A task has one agent at a time', e.task);
  },

  said(d, e) {
    const t = mine(d, e);
    if (t) t.owed = t.owed.filter((s) => s.id !== e.id);
  },

  turn_ended(d, e) {
    const t = mine(d, e);
    if (t?.step !== 'build' || t.agent !== 'on') return;
    t.retries = 0;
    if (e.busy) return note(d, `${titleOf(t)} stays open`, 'Its turn ended while something still runs', t.n);
    if (t.owed.length) return;
    if (t.nudged) return block(d, t, { text: 'Its agent stopped twice without finishing' });
    t.nudged = true;
    owe(d, t, 'engine', t.kind ? FINISH_STEP(t.kind) : FINISH);
    note(d, `Asked ${nameOf(t)} to finish`, 'Its turn ended and nothing runs', t.n);
  },

  task_done(d, e) {
    const t = mine(d, e);
    if (!t || ['ready', 'done', 'aside'].includes(t.step)) return;
    if (e.place) tick(t, e.place, e);
    const summary = [...(t.said ?? []), ...(e.place ? [] : [e.summary])].join('\n');
    Object.assign(t, { step: 'ready', summary, works: e.works ?? t.works, commits: e.commits });
    t.resume = t.waitUntil = t.needs = undefined;
    note(d, `Task ${t.n} reported done`, plural(e.commits.length, 'commit'), t.n);
    // Its agent has not seen your last message yet.
    if (t.owed.some((s) => s.from === 'you')) return sendBack(d, t);
    t.owed = [];
    d.b.queue.push(t.n);
  },

  subtask_done(d, e) {
    const t = mine(d, e);
    if (t?.step !== 'build') return;
    tick(t, e.place, e);
    t.nudged = false;
    owe(d, t, 'engine', e.next);
    note(d, `Task ${t.n} finished subtask ${e.place}`, 'It is checked and committed', t.n);
  },

  not_proven(d, e) {
    const t = mine(d, e);
    if (t?.step !== 'build') return;
    t.nudged = false;
    owe(d, t, 'engine', `Not done yet: ${e.detail}\nFix it and call task_done again.`);
    note(d, `Sent task ${t.n} back to its agent`, e.detail.split('\n')[0], t.n);
  },

  task_blocked(d, e) {
    const t = mine(d, e);
    if (t?.step === 'build') block(d, t, e.needs);
  },

  step_done(d, e) {
    const t = mine(d, e);
    if (t?.kind && t.step === 'build') endStep(d, t, e.out, e.screens);
  },

  agent_ended(d, e) {
    const t = taskOf(d, e.task);
    const last = t?.tries.at(-1);
    if (!t || last?.n !== e.try || (e.session && last.session && e.session !== last.session)) return;
    const crashed = t.agent === 'on' && t.step === 'build';
    agentGone(t);
    if (!crashed) return;
    if (!e.passes || t.retries >= RETRY_MINUTES.length) return block(d, t, { text: e.reason });
    t.waitUntil = d.at + RETRY_MINUTES[t.retries] * 60_000;
    t.retries++;
    t.resume = 'crash';
    note(d, `${titleOf(t)} goes on at ${hhmm(t.waitUntil)}`, e.reason, t.n);
  },

  session_lost(d, e) {
    const t = mine(d, e);
    if (!t) return;
    agentGone(t);
    endTry(d, t, 'lost');
    t.lost++;
    note(d, `${titleOf(t)} lost its session`, e.reason, t.n);
    if (t.step === 'build' && t.lost > 1) block(d, t, { text: `Its session was lost twice: ${e.reason}` });
  },

  asking(d, e) {
    const t = mine(d, e);
    if (!t) return;
    t.asks = (e.what && !e.alone) || undefined;
    if (e.what) note(d, `${titleOf(t)} asks you first`, e.what, t.n);
    else note(d, `${titleOf(t)} goes on`, 'Its question is no longer open', t.n);
  },

  silence(d, e) {
    const t = mine(d, e);
    if (t?.step !== 'build' || t.agent !== 'on') return;
    t.stalls++;
    stopAgent(d, t);
    if (t.stalls > 1) return block(d, t, { text: 'It showed no activity for 8 minutes, twice' });
    t.resume = 'stall';
    note(d, `Stopped the agent of ${nameOf(t)}`, 'No activity for 8 minutes. It is resumed once', t.n);
  },

  limit(d, e) {
    // A minute of margin, so nothing starts just before the reset.
    d.b.hold = Math.max(d.b.hold ?? 0, e.until + 60_000);
    const t = mine(d, e);
    if (!t) return;
    agentGone(t);
    if (t.step === 'build') t.resume ??= 'limit';
    note(d, `${titleOf(t)} stopped at the usage limit`, `It goes on after ${hhmm(e.until)}`, t.n);
  },

  merge_result(d, e) {
    const t = inLane(d, e.task, 'merge');
    if (!t) return;
    if (!e.ok) return failed(d, t, e);
    note(d, `Merged task ${t.n}`, e.detail, t.n);
    if (t.owed.length) return sendBack(d, t);
    d.b.lane = { task: t.n, step: 'save', sent: false };
  },

  check_result(d, e) {
    const t = inLane(d, e.task, 'check');
    if (t) checked(d, t, e);
  },

  check_changed(d, e) {
    const t = inLane(d, e.task, 'merge') ?? inLane(d, e.task, 'check');
    if (!t || d.b.ask) return;
    const needs = changedCheck(d.b, e.line);
    d.b.ask = { task: t.n, line: e.line, needs };
    note(d, ASKS, needs.example ?? '', t.n);
    d.commands.push({ kind: 'needs_you', task: t.n, needs });
  },

  check_answer(d, e) {
    const { ask, lane } = d.b;
    if (!ask || !lane || ask.line !== e.line)
      return note(d, 'Left out an answer about the check command', 'That question is no longer open');
    d.b.check = { command: e.run ? e.line : d.b.check.command, line: e.line };
    d.b.ask = undefined;
    lane.sent = false;
    note(d, `Approved ${named(d.b.check.command)}`, 'You answered it');
  },

  saved(d, e) {
    const t = inLane(d, e.task, 'save');
    if (!t) return;
    d.b.lane = undefined;
    t.step = 'done';
    endTry(d, t, 'done');
    stopAgent(d, t);
    screensChanged(d, t);
    note(d, `Task ${t.n} is done`, t.summary ?? '', t.n);
  },

  restarting(d, e) {
    d.b.restarting = e.on || undefined;
  },

  restart(d) {
    d.b.restarting = undefined;
    for (const t of everyTask(d.b)) {
      if (t.step === 'build' && t.agent !== 'off') t.resume ??= 'restart';
      agentGone(t);
    }
    if (d.b.status === 'stopped' || d.b.status === 'done') return;
    const { lane } = d.b;
    // A server from before checked each task after its merge.
    if (lane?.step === 'check' && !taskOf(d, lane.task)?.kind) lane.step = 'merge';
    if (lane) lane.sent = false;
    for (const a of d.b.adding ?? []) a.sent = false;
    for (const t of d.b.tasks) if (t.step === 'aside') d.commands.push({ kind: 'aside', task: t.n, why: asideWhy(t) });
    d.b.ask = d.b.wake = undefined;
    note(d, 'Went on from the saved state', 'Mekk restarted');
  },

  pause(d, e) {
    const f = d.b.features.find((x) => x.id === e.feature);
    if (e.feature && (!f || isDone(d.b, f))) return;
    if (f) {
      f.paused = true;
      if (!hasStarted(d.b, f)) return note(d, `Paused ${f.name || 'the build'}`, 'The build stops when it gets there');
    }
    if (d.b.status !== 'running' && d.b.status !== 'pausing') return;
    if (e.afterTask) {
      d.b.status = 'pausing';
      return note(d, 'Starting no new tasks', 'You asked to pause after the tasks that run');
    }
    d.b.status = 'paused';
    d.b.wake = undefined;
    for (const t of everyTask(d.b)) {
      if (t.step !== 'build' || t.agent !== 'on') continue;
      stopAgent(d, t);
      t.resume = 'paused';
    }
    note(d, 'Paused', 'You asked for it');
  },

  resume(d, e) {
    const { at } = turnOf(d.b);
    const f = d.b.features.find((x) => x.id === e.feature);
    if (e.feature && !f) return;
    if (f && (d.b.status === 'waiting' || (f !== at && !hasStarted(d.b, f)))) {
      f.paused = undefined;
      return note(d, `${f.name || 'The build'} is no longer paused`, 'You asked for it');
    }
    if (d.b.status !== 'pausing' && d.b.status !== 'paused' && d.b.status !== 'running') return;
    // One that has not started stays paused, apart from the one the build stopped at.
    for (const x of d.b.features) if (x === at || hasStarted(d.b, x)) x.paused = undefined;
    d.b.status = 'running';
    for (const t of everyTask(d.b)) t.waitUntil = undefined;
    note(d, 'Resumed', 'You asked for it');
  },

  stop(d) {
    if (d.b.status === 'stopped' || d.b.status === 'done') return;
    d.b.status = 'stopped';
    d.b.queue = [];
    d.b.lane = d.b.wake = d.b.ask = undefined;
    for (const t of everyTask(d.b)) {
      stopAgent(d, t);
      endTry(d, t, 'stopped');
    }
    note(d, 'Stopped', 'You asked for it');
  },

  start_over(d, e) {
    const t = taskOf(d, e.task);
    if (!t || t.kind || d.b.status === 'stopped') return;
    if (t.step === 'done' || d.b.lane?.task === t.n)
      return note(d, `Did not start task ${t.n} over`, 'Its work is merged already or right now', t.n);
    reopen(d);
    takeBack(d, t);
    stopAgent(d, t);
    endTry(d, t, 'replaced');
    sendBack(d, t);
    fresh(t);
    t.owed = t.owed.filter((s) => s.from === 'you');
    t.resume = t.waitUntil = t.needs = t.ticked = t.said = undefined;
    Object.assign(t, askedNow(d));
    note(d, `Task ${t.n} starts over`, 'You asked for it', t.n);
  },

  add_task(d, e) {
    if (d.b.status === 'stopped') return;
    const t = pushTask(d, e);
    Object.assign(t, askedNow(d));
    reopen(d);
    note(d, `Added task ${t.n}`, 'You asked for it', t.n);
  },

  add_features(d, e) {
    const { found } = e;
    if (found) d.b.adding = d.b.adding?.filter((a) => a.id !== found.id);
    if (d.b.status === 'stopped') return;
    if (e.screens?.length) d.b.screens = [...(d.b.screens ?? []), ...e.screens];
    for (const { tasks, ...rest } of e.features) {
      const f: EngineFeature = {
        ...rest,
        id: freeId(d.b, rest.id),
        tasks: [],
        ...(found && { found: { why: found.why } }),
      };
      d.b.features.push(f);
      for (const t of tasks) Object.assign(pushTask(d, t, f), found ? {} : askedNow(d));
      note(d, `Added ${f.name}`, found?.why ?? 'It comes after the features there');
    }
    if (!found) reopen(d);
  },

  not_joined(d, e) {
    const a = d.b.adding?.find((x) => x.id === e.id);
    d.b.adding = d.b.adding?.filter((x) => x !== a);
    if (!a || !('plan' in a) || d.b.status === 'stopped') return;
    leavePlan(d, a);
    note(d, `${a.name} stays a plan`, e.why);
  },

  added(d, e) {
    const items = d.b.adding?.filter((a) => e.items.some((i) => i.id === a.id)) ?? [];
    d.b.adding = d.b.adding?.filter((a) => !items.includes(a));
    if (d.b.status === 'stopped') return;
    for (const f of e.found) {
      const id = e.items.find((i) => i.text === f.text)?.id;
      asked(
        d,
        f,
        items.find((a) => a.id === id),
      );
    }
  },

  accept(d, e) {
    const s = screenOf(d, e.screen);
    if (!s || s.back) return;
    s.accepted = true;
    note(d, `${s.name} is good`, 'You looked at it');
  },

  send_back(d, e) {
    const s = screenOf(d, e.screen);
    if (!s || s.back || d.b.status === 'stopped') return;
    reopen(d);
    goBack(d, s, e.note);
    note(d, `${s.name} goes back`, e.note || 'It differs from its drawing');
  },

  finding(d, e) {
    const t = d.b.steps?.find((s) => s.n === e.task);
    const f = t?.out?.findings?.[e.place];
    if (!t || !f || (f.task && !changedNothing(d.b, f.task)) || f.left || (e.again && d.b.status === 'stopped')) return;
    if (!e.again) {
      f.left = true;
      return note(d, 'A problem stays as it is', f.text);
    }
    reopen(d);
    fixAgain(d, t, f);
    note(d, 'A problem goes back', f.text);
  },

  set_aside(d, e) {
    const t = taskOf(d, e.task);
    if (!t || t.step === 'done' || t.step === 'aside' || d.b.status === 'stopped') return;
    if (t.kind) return t.step === 'blocked' ? endStep(d, t, { result: 'none', problem: 'You left it out' }) : undefined;
    leaveOut(d, t);
  },

  leave_out(d, e) {
    const f = d.b.features.find((x) => x.id === e.feature);
    if (!f || d.b.status === 'stopped') return;
    if (f.found?.plan && !f.found.out) {
      f.found.out = true;
      return note(d, `Left out ${f.name}`, 'You asked for it');
    }
    const own = f.tasks;
    for (const t of d.b.tasks) if (own.includes(t.n) && t.step !== 'done' && t.step !== 'aside') leaveOut(d, t);
  },

  removed(d, e) {
    const f = d.b.features.find((x) => x.id === e.feature);
    if (!f?.found || f.found.out) return;
    f.found.out = true;
    note(d, `Removed ${f.name}`, 'You asked for it');
  },

  build_rest(d) {
    if (d.b.status === 'stopped') return;
    // While it still goes on, only what failed shows as not built, so only that is tried again.
    if (d.b.status === 'done' && late(d)) d.b.until = undefined;
    reopen(d);
    note(d, 'Builds the rest', 'You asked for it');
    for (const t of d.b.tasks.filter(gaveUp)) {
      Object.assign(t, askedNow(d), { step: 'open', needs: undefined });
      fresh(t);
      owe(d, t, 'engine', AGAIN);
    }
  },

  set(d, e) {
    if (e.atOnce) {
      d.b.atOnce = e.atOnce;
      note(d, `Runs up to ${plural(e.atOnce, 'task')} at once`, 'You asked for it');
    }
    if (e.more !== undefined) d.b.more = e.more ?? undefined;
    if (e.until !== undefined) d.b.until = e.until ?? undefined;
    if (e.until === undefined && e.more === undefined) return;
    const { until, more } = d.b;
    if (until) d.b.night ??= [];
    const then = until && more ? 'Looks for more work when all is built' : 'Stops when all is built';
    note(d, until ? `Starts nothing new after ${hhmm(until)}. ${then}` : then, 'You asked for it');
  },

  answer(d, e) {
    const step = taskOf(d, e.task)?.step;
    if (step === 'blocked' || step === 'aside') tell(d, e);
    else note(d, `Left out an answer for task ${e.task}`, 'Its question is already answered', e.task);
  },

  message: tell,
};
