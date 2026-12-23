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
export type Needs = { text: string; example?: string; answers?: { text: string; result: string }[] };

export type EngineTask = {
  n: number;
  text: string;
  files: string[];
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

export type Decision = { at: number; task?: number; did: string; why: string };

export type Build = {
  status: 'running' | 'pausing' | 'paused' | 'stopped' | 'done';
  atOnce: number;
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
  history: Decision[];
};

type FromAgent = { task: number; try: number };

export type BuildEvent = { at: number } & (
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
  | { kind: 'merge_result'; task: number; ok: boolean; detail: string }
  // A failed check has been taken out of the build's branch again before this is sent.
  | { kind: 'check_result'; task: number; ok: boolean; detail: string }
  | { kind: 'saved'; task: number }
  | { kind: 'time' }
  // The server started again, so no agent process is left.
  | { kind: 'restart' }
  // Mekk waits for the running turns before it restarts, or no longer does.
  | { kind: 'restarting'; on: boolean }
  | { kind: 'pause'; afterTask: boolean }
  | { kind: 'resume' }
  | { kind: 'stop' }
  | { kind: 'start_over'; task: number }
  | { kind: 'add_task'; text: string; files: string[] }
  | { kind: 'answer'; task: number; text: string }
  | { kind: 'message'; task: number; text: string }
);

export type Command =
  // The only command that sends the task's brief.
  | { kind: 'start'; task: number; try: number; say: Say[] }
  | { kind: 'resume'; task: number; try: number; session: string; why: ResumeWhy; say: Say[] }
  | { kind: 'say'; task: number; try: number; say: Say }
  // With a session, only that one is stopped.
  | { kind: 'stop'; task: number; try: number; session?: string }
  // After a restart merge, check and save can come a second time for the same task.
  | { kind: 'merge'; task: number }
  | { kind: 'check'; task: number }
  | { kind: 'save'; task: number; summary: string; works?: string; commits: string[] }
  | { kind: 'needs_you'; task: number; needs: Needs }
  // Replaces the last one: send a time event then.
  | { kind: 'wait'; until: number }
  | { kind: 'finish' };
