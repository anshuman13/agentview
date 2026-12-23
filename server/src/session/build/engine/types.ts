import type { BuildDecision, BuildNeeds } from '../../../../../shared/protocol.js';

export type ResumeWhy = 'limit' | 'crash' | 'restart' | 'stall' | 'paused' | 'message';

// One agent session for a task. Without `end` it is the task's live try, also while no process runs for it.
export type Try = {
  n: number;
  session?: string;
  start: number;
  end?: number;
  result?: 'done' | 'lost' | 'replaced' | 'stopped';
};

// What a task's agent still has to be told. It stays here until the runner reports it as said.
export type Say = { id: number; from: 'you' | 'engine'; text: string; sent?: boolean };

// A question with what each answer leads to, or only a text when the engine itself needs you.
export type Needs = BuildNeeds;

export type EngineTask = {
  n: number;
  text: string;
  files: string[];
  // The tasks that must be done before it starts.
  after?: number[];
  // It looks for more work for the goal and adds tasks to the spec, while a stop time is not reached.
  more?: true;
  // open: waits for a free place. ready: its agent is done, and it waits to be merged or is merged now (Build.lane).
  step: 'open' | 'build' | 'ready' | 'blocked' | 'done';
  tries: Try[];
  // The process of the last try. stopping: told to stop, and agent_ended has not come yet.
  agent: 'off' | 'on' | 'stopping';
  owed: Say[];
  resume?: ResumeWhy;
  waitUntil?: number;
  needs?: Needs;
  summary?: string;
  // What the user can do now.
  works?: string;
  commits: string[];
  // Why it waits for a place, so the history says it once.
  held?: string;
  nudged: boolean;
  stalls: number;
  retries: number;
  fails: number;
  lost: number;
};

export type Lane = { task: number; step: 'merge' | 'check' | 'save'; sent: boolean };

// The spec's check command. command: the one you approved, the only one that runs. line: what the spec said when you did,
// so a change to it asks again.
export type Check = { command?: string; line?: string };

// What the history says when the check command needs you.
export const ASKS = 'The check command needs your approval';

export type Build = {
  // waiting: another build of its chat goes first.
  status: 'waiting' | 'running' | 'pausing' | 'paused' | 'stopped' | 'done';
  atOnce: number;
  // How many the usage limits leave room for, at the last event.
  room?: number;
  check: Check;
  // It waits for nobody: a blocked task is left, and the build ends when nothing else can go on.
  auto?: true;
  // The stop time: no task starts after it, and until then it looks for more work once every task is done.
  until?: number;
  // The searches for more work in a row that found none.
  dry?: number;
  // The runner was asked for a task that looks for more work.
  looking?: true;
  // The spec names another check command than the one you approved, and the lane waits for your answer.
  ask?: { task: number; line?: string; needs: Needs };
  tasks: EngineTask[];
  // Tasks that are ready, in the order they are merged.
  queue: number[];
  // The one task that is merged, checked or saved now.
  lane?: Lane;
  // No agent is started or resumed before this time.
  hold?: number;
  // Mekk is about to restart, so no agent is started or resumed.
  restarting?: boolean;
  // The time the runner was last asked to come back at.
  wake?: number;
  says: number;
  history: BuildDecision[];
};

export type NewTask = Pick<EngineTask, 'text' | 'files' | 'after' | 'more'>;

type FromAgent = { task: number; try: number };

// room: how many tasks the usage limits leave room for now.
export type BuildEvent = { at: number; room?: number } & (
  | { kind: 'begin' }
  | ({ kind: 'agent_started'; session: string } & FromAgent)
  // The agent took in a message from a start, resume or say command.
  | ({ kind: 'said'; id: number } & FromAgent)
  // busy: a command or helper still runs, or a message waits for the next turn.
  | ({ kind: 'turn_ended'; busy: boolean } & FromAgent)
  // commits: all commits of the task so far, those from before it was sent back included.
  | ({ kind: 'task_done'; summary: string; works?: string; commits: string[] } & FromAgent)
  | ({ kind: 'task_blocked'; needs: Needs } & FromAgent)
  // The process is gone: after a stop command, or by a crash or lost connection. passes: trying again can help.
  | ({ kind: 'agent_ended'; session?: string; reason: string; passes: boolean } & FromAgent)
  // The provider cannot resume this session.
  | ({ kind: 'session_lost'; reason: string } & FromAgent)
  | ({ kind: 'silence' } & FromAgent)
  // With a task, its turn was cut off there and its process is gone. Without one, the limit is close.
  | ({ kind: 'limit'; until: number } & Partial<FromAgent>)
  // yours: only you can solve it, such as your own uncommitted changes that are in the way.
  | { kind: 'merge_result'; task: number; ok: boolean; detail: string; yours?: boolean }
  // A failed check has been taken out of the build's branch again before this is sent.
  | { kind: 'check_result'; task: number; ok: boolean; detail: string; yours?: boolean }
  // The spec's check command is not the approved one any more, so nothing was merged or checked.
  | { kind: 'check_changed'; task: number; line?: string }
  // Your answer to that. line: the command you were asked about. run: use it, or else keep the approved one.
  | { kind: 'check_answer'; line?: string; run: boolean }
  // A stopped build could not take an unchecked merge out of its branch.
  | { kind: 'left_in'; task: number; why: string }
  // found: the open tasks the spec has after the ones known here, once a search for more work is over.
  | { kind: 'saved'; task: number; found?: NewTask[] }
  | { kind: 'time' }
  // The server started again, so no agent process is left.
  | { kind: 'restart' }
  // Mekk waits for the running turns before it restarts, or no longer does.
  | { kind: 'restarting'; on: boolean }
  | { kind: 'pause'; afterTask: boolean }
  | { kind: 'resume' }
  | { kind: 'stop' }
  | { kind: 'start_over'; task: number }
  // The runner has put it at the end of the spec's list.
  | ({ kind: 'add_task' } & NewTask)
  // null takes the stop time away.
  | { kind: 'set'; atOnce?: number; until?: number | null }
  | { kind: 'answer'; task: number; text: string }
  | { kind: 'message'; task: number; text: string }
);

export type Command =
  // The only command that sends the task's brief.
  | { kind: 'start'; task: number; try: number; say: Say[] }
  | { kind: 'resume'; task: number; try: number; session: string; why: ResumeWhy; say: Say[] }
  | { kind: 'say'; task: number; try: number; say: Say[] }
  // With a session, only that one is stopped.
  | { kind: 'stop'; task: number; try: number; session?: string }
  // After a restart merge, check and save can come a second time for the same task.
  | { kind: 'merge'; task: number }
  | { kind: 'check'; task: number }
  | { kind: 'save'; task: number; summary: string; works?: string; commits: string[] }
  | { kind: 'needs_you'; task: number; needs: Needs }
  // Replaces the last one: send a time event then.
  | { kind: 'wait'; until: number }
  // Adds a task to the spec that looks for more work.
  | { kind: 'look' }
  | { kind: 'finish' };
