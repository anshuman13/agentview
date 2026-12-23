import { hhmm, RETRY_MINUTES } from '../../../../../shared/build/build.js';
import { plural } from '../../../../../shared/util.js';
import { agentGone, block, endTry, fresh, liveTry, note, owe, stopAgent, taskOf, type Draft } from './draft.js';
import { late, schedule } from './schedule.js';
import { ASKS, type Build, type BuildEvent, type Command, type EngineTask, type Needs, type NewTask } from './types.js';

// A task whose merge or check failed this many times needs you.
const MAX_FAILS = 3;
const FINISH = 'You stopped without calling task_done or task_blocked. Finish the task, or say what blocks you.';

type Kind = BuildEvent['kind'];
type Of<K extends Kind> = Extract<BuildEvent, { kind: K }>;

const newTask = (n: number, { text, files, after, more }: NewTask): EngineTask => ({
  n,
  text,
  files,
  ...(after?.length && { after }),
  ...(more && { more }),
  step: 'open',
  tries: [],
  agent: 'off',
  owed: [],
  commits: [],
  nudged: false,
  stalls: 0,
  retries: 0,
  fails: 0,
  lost: 0,
});

// A task keeps its place in the spec, so one that is already ticked or set aside there is passed as over.
export const newBuild = (tasks: (NewTask & { over?: boolean })[], atOnce: number, check?: string): Build => ({
  status: 'running',
  atOnce,
  check: { command: check, line: check },
  tasks: tasks.map((t, i) => ({ ...newTask(i + 1, t), ...(t.over && { step: 'done' as const }) })),
  queue: [],
  says: 0,
  history: [],
});

// The build engine: the state and an event give the new state and what to do. It reads nothing and holds no timers.
// The runner saves the state before it carries out a command.
export function step(build: Build, event: BuildEvent): { build: Build; commands: Command[] } {
  const d: Draft = { b: structuredClone(build), at: event.at, commands: [] };
  if (event.room !== undefined) d.b.room = event.room;
  (on[event.kind] as (d: Draft, e: BuildEvent) => void)(d, event);
  schedule(d);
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
function failed(d: Draft, t: EngineTask, what: string, e: { detail: string; yours?: boolean }) {
  const text = `${what}: ${e.detail}`;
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
  owe(d, t, 'engine', `${text}\nFix it, commit, and call task_done again.`);
  if (t.fails >= MAX_FAILS) return block(d, t, { text: `${first} (${t.fails} times)` });
  note(d, `Sent task ${t.n} back to its agent`, first, t.n);
}

const named = (command?: string) => (command ? `\`${command}\`` : 'no check');

// The first answer runs the command the spec names, the second keeps to what was approved.
function changedCheck(b: Build, line?: string): Needs {
  if (!b.check.command && line)
    return {
      text: 'May the build run this check command after each merge?',
      example: `The spec names ${named(line)}, and you have not approved it.`,
      answers: [
        { text: 'Run it', result: `After each merge the build runs ${named(line)}` },
        { text: 'Run no check', result: 'Tasks are merged without a check' },
      ],
    };
  return {
    text: "The build's check command has changed. Which one may it run?",
    example: `You approved ${named(b.check.command)}, and the spec now says ${named(line)}.`,
    answers: [
      { text: 'The new one', result: `After each merge the build runs ${named(line)}` },
      { text: 'The approved one', result: `After each merge the build still runs ${named(b.check.command)}` },
    ],
  };
}

// The result the lane waits for. Anything else is late or doubled.
const inLane = (d: Draft, task: number, at: 'merge' | 'check' | 'save') =>
  d.b.lane?.task === task && d.b.lane.step === at && d.b.lane.sent ? taskOf(d, task) : undefined;

// An ended build goes on when you give it work.
function reopen(d: Draft) {
  if (d.b.status !== 'done') return;
  d.b.status = 'running';
  if (late(d)) d.b.until = undefined;
}

function tell(d: Draft, e: { task: number; text: string }) {
  const t = taskOf(d, e.task);
  if (!t) return;
  if (t.step === 'blocked') reopen(d);
  if (d.b.status === 'stopped' || t.step === 'done' || (d.b.lane?.task === t.n && d.b.lane.step === 'save'))
    return note(d, `Your message did not reach task ${t.n}`, 'It is already over', t.n);
  owe(d, t, 'you', e.text);
  fresh(t);
  note(d, `Passed your message to task ${t.n}`, 'You wrote to it', t.n);
  if (t.step === 'blocked') {
    t.step = 'open';
    t.needs = undefined;
  } else if (d.b.queue.includes(t.n)) sendBack(d, t);
}

const on: { [K in Kind]: (d: Draft, e: Of<K>) => void } = {
  begin(d) {
    d.b.status = 'running';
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
    note(d, `Refused a second agent for task ${e.task}`, 'A task has one agent at a time', e.task);
  },

  said(d, e) {
    const t = mine(d, e);
    if (t) t.owed = t.owed.filter((s) => s.id !== e.id);
  },

  turn_ended(d, e) {
    const t = mine(d, e);
    if (t?.step !== 'build' || t.agent !== 'on') return;
    t.retries = 0;
    if (e.busy) return note(d, `Task ${t.n} stays open`, 'Its turn ended while something still runs', t.n);
    if (t.owed.length) return;
    if (t.nudged) return block(d, t, { text: 'Its agent stopped twice without finishing' });
    t.nudged = true;
    owe(d, t, 'engine', FINISH);
    note(d, `Asked task ${t.n} to finish`, 'Its turn ended and nothing runs', t.n);
  },

  task_done(d, e) {
    const t = mine(d, e);
    if (!t || t.step === 'ready' || t.step === 'done') return;
    Object.assign(t, { step: 'ready', summary: e.summary, works: e.works, commits: e.commits });
    t.resume = t.waitUntil = t.needs = undefined;
    note(d, `Task ${t.n} reported done`, plural(e.commits.length, 'commit'), t.n);
    // Its agent has not seen your last message yet.
    if (t.owed.some((s) => s.from === 'you')) return sendBack(d, t);
    t.owed = [];
    d.b.queue.push(t.n);
  },

  task_blocked(d, e) {
    const t = mine(d, e);
    if (t?.step === 'build') block(d, t, e.needs);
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
    note(d, `Task ${t.n} goes on at ${hhmm(t.waitUntil)}`, e.reason, t.n);
  },

  session_lost(d, e) {
    const t = mine(d, e);
    if (!t) return;
    agentGone(t);
    endTry(d, t, 'lost');
    t.lost++;
    note(d, `Task ${t.n} lost its session`, e.reason, t.n);
    if (t.step === 'build' && t.lost > 1) block(d, t, { text: `Its session was lost twice: ${e.reason}` });
  },

  silence(d, e) {
    const t = mine(d, e);
    if (t?.step !== 'build' || t.agent !== 'on') return;
    t.stalls++;
    stopAgent(d, t);
    if (t.stalls > 1) return block(d, t, { text: 'It showed no activity for 8 minutes, twice' });
    t.resume = 'stall';
    note(d, `Stopped the agent of task ${t.n}`, 'No activity for 8 minutes. It is resumed once', t.n);
  },

  limit(d, e) {
    // A minute of margin, so nothing starts just before the reset.
    d.b.hold = Math.max(d.b.hold ?? 0, e.until + 60_000);
    const t = mine(d, e);
    if (!t) return;
    agentGone(t);
    if (t.step === 'build') t.resume ??= 'limit';
    note(d, `Task ${t.n} stopped at the usage limit`, `It goes on after ${hhmm(e.until)}`, t.n);
  },

  merge_result(d, e) {
    const t = inLane(d, e.task, 'merge');
    if (!t) return;
    if (!e.ok) return failed(d, t, 'The merge failed', e);
    d.b.lane = { task: t.n, step: 'check', sent: false };
  },

  check_result(d, e) {
    const t = inLane(d, e.task, 'check');
    if (!t) return;
    if (!e.ok) return failed(d, t, 'The check failed', e);
    note(d, `Merged task ${t.n}`, e.detail, t.n);
    if (t.owed.length) return sendBack(d, t);
    d.b.lane = { task: t.n, step: 'save', sent: false };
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

  left_in(d, e) {
    note(d, `Task ${e.task} is still on the build's branch, unchecked`, e.why, e.task);
  },

  saved(d, e) {
    const t = inLane(d, e.task, 'save');
    if (!t) return;
    d.b.lane = undefined;
    t.step = 'done';
    endTry(d, t, 'done');
    stopAgent(d, t);
    note(d, `Task ${t.n} is done`, t.summary ?? '', t.n);
    if (!t.more) return;
    d.b.dry = e.found?.length ? 0 : (d.b.dry ?? 0) + 1;
    for (const f of e.found ?? []) d.b.tasks.push(newTask(d.b.tasks.length + 1, f));
    note(d, `Found ${plural(e.found?.length ?? 0, 'more task')}`, 'There is time until the stop time', t.n);
  },

  restarting(d, e) {
    d.b.restarting = e.on || undefined;
  },

  restart(d) {
    d.b.restarting = undefined;
    for (const t of d.b.tasks) {
      if (t.step === 'build' && t.agent !== 'off') t.resume ??= 'restart';
      agentGone(t);
    }
    if (d.b.status === 'stopped' || d.b.status === 'done') return;
    if (d.b.lane) d.b.lane.sent = false;
    d.b.ask = d.b.wake = d.b.looking = undefined;
    note(d, 'Went on from the saved state', 'Mekk restarted');
  },

  pause(d, e) {
    if (d.b.status !== 'running' && d.b.status !== 'pausing') return;
    if (e.afterTask) {
      d.b.status = 'pausing';
      return note(d, 'Starting no new tasks', 'You asked to pause after the tasks that run');
    }
    d.b.status = 'paused';
    d.b.wake = undefined;
    for (const t of d.b.tasks) {
      if (t.step !== 'build' || t.agent !== 'on') continue;
      stopAgent(d, t);
      t.resume = 'paused';
    }
    note(d, 'Paused', 'You asked for it');
  },

  resume(d) {
    if (d.b.status !== 'pausing' && d.b.status !== 'paused' && d.b.status !== 'running') return;
    d.b.status = 'running';
    for (const t of d.b.tasks) t.waitUntil = undefined;
    note(d, 'Resumed', 'You asked for it');
  },

  stop(d) {
    if (d.b.status === 'stopped' || d.b.status === 'done') return;
    d.b.status = 'stopped';
    d.b.queue = [];
    d.b.lane = d.b.wake = d.b.ask = undefined;
    for (const t of d.b.tasks) {
      stopAgent(d, t);
      endTry(d, t, 'stopped');
    }
    note(d, 'Stopped', 'You asked for it');
  },

  start_over(d, e) {
    const t = taskOf(d, e.task);
    if (!t || d.b.status === 'stopped') return;
    if (t.step === 'done' || d.b.lane?.task === t.n)
      return note(d, `Did not start task ${t.n} over`, 'Its work is merged already or right now', t.n);
    reopen(d);
    stopAgent(d, t);
    endTry(d, t, 'replaced');
    sendBack(d, t);
    fresh(t);
    t.owed = t.owed.filter((s) => s.from === 'you');
    t.resume = t.waitUntil = t.needs = undefined;
    note(d, `Task ${t.n} starts over`, 'You asked for it', t.n);
  },

  add_task(d, e) {
    if (d.b.status === 'stopped') return;
    const n = d.b.tasks.length + 1;
    d.b.tasks.push(newTask(n, e));
    d.b.looking = undefined;
    reopen(d);
    note(d, `Added task ${n}`, e.more ? 'Every task is done, and there is time left' : 'You asked for it', n);
  },

  set(d, e) {
    if (e.atOnce) {
      d.b.atOnce = e.atOnce;
      note(d, `Runs up to ${plural(e.atOnce, 'task')} at once`, 'You asked for it');
    }
    if (e.until === undefined) return;
    d.b.until = e.until ?? undefined;
    d.b.dry = undefined;
    note(d, e.until ? `Keeps going until ${hhmm(e.until)}` : 'Stops when every task is done', 'You asked for it');
  },

  answer(d, e) {
    if (taskOf(d, e.task)?.step === 'blocked') tell(d, e);
    else note(d, `Left out an answer for task ${e.task}`, 'Its question is already answered', e.task);
  },

  message: tell,
};
