import type {
  CompareDifference,
  ComparedScreen,
  ComparePicture,
  DesignScreen,
  DesignState,
} from '../../../../../shared/build/design.js';
import type { BuildDecision, BuildNeeds, FinalCheck, StepKind } from '../../../../../shared/protocol.js';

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

// One feature of the build, with the places of its tasks. Whether it runs or is done follows from those.
export type EngineFeature = {
  id: string;
  // Empty in a build without a plan.
  name: string;
  // What it does, as you approved it.
  text?: string;
  tasks: number[];
  // When it was built and reviewed for the first time.
  doneAt?: number;
  // You paused it: the build stops there until you press Resume.
  paused?: true;
  // The search found it, for this reason. plan: it stayed a plan, with this slug, and has no tasks.
  // out: you left that plan out, or had its work taken out again.
  found?: { why: string; plan?: string; out?: true };
};

export type EngineTask = {
  n: number;
  text: string;
  files: string[];
  // The tasks that must be done before it starts.
  after?: number[];
  // The names of the screens it changes.
  screens?: string[];
  // It only looked for more work, in a build from before that was a step.
  more?: true;
  // A step after the tasks, in `Build.steps`: the check or review of `feature`, a search for more work, or the recap of the build. seen: the tasks
  // that were done when it began.
  kind?: StepKind;
  feature?: string;
  seen?: number[];
  // The screens a review looks at.
  due?: string[];
  out?: StepOut;
  // The check or the review asked for it, or you sent a screen back, and then `back` is that screen.
  fix?: true;
  back?: string;
  // The task whose agent built what this one fixes. It goes on in that agent's chat.
  chat?: number;
  // You asked for it after the stop time, so it still starts.
  afterStop?: true;
  // aside: you set it aside, and the build ends without it.
  // open: waits for a free place. ready: its agent is done, and it waits to be merged or is merged now (Build.lane).
  step: 'open' | 'build' | 'ready' | 'blocked' | 'aside' | 'done';
  tries: Try[];
  // The process of the last try. stopping: told to stop, and agent_ended has not come yet.
  agent: 'off' | 'on' | 'stopping';
  owed: Say[];
  resume?: ResumeWhy;
  waitUntil?: number;
  // Its agent waits for your permission. A task keeps its files, and its place is free for another one. A review, search
  // or recap lets the rest of the build go on.
  asks?: true;
  needs?: Needs;
  // The places of its subtasks that are done, from 1.
  ticked?: number[];
  // What its agent said of each of them.
  said?: string[];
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

// What a step gave. problem: why it gave nothing.
export type StepOut = {
  problem?: string;
  // check: what the command gave, none when it did not run.
  result?: FinalCheck['result'];
  // review
  // left: you left it as it is. built: the task that made what is wrong.
  findings?: (FinalCheck['findings'][number] & { left?: true; built?: number })[];
  checked?: string;
  unchecked?: string[];
  // recap: by part what you can do now and how to try it, and what is left for you.
  parts?: { id: string; now: string; try?: string }[];
  left?: { task?: number; title: string; detail: string }[];
  // look: none when nothing was worth doing. tried: where it looked.
  found?: Found;
  tried?: string;
};

// The one thing a search found: a bug or small change with its task, or a new feature or layout with only its plan.
type About = { name: string; notice: string; why: string };
export type FoundPlan = About & { plan: string };
export type Found = About & ({ plan: string } | { what: string; files: string[]; screens: string[]; done: string });

// A screen of the design, from its drawing to what was built.
export type EngineScreen = Pick<DesignScreen, 'id' | 'name' | 'app' | 'change' | 'why'> & {
  // The approved drawing and its states.
  version?: number;
  states: DesignState[];
  // The tasks that change it.
  tasks: number[];
  // The real screen, handed in by this task or step. The files are in the design's `built` folder.
  shot?: { at: number; task: number; pictures: ComparePicture[] };
  // What the review found beside the drawing, until the screen changes again.
  compared?: { differences: CompareDifference[]; problem?: string };
  accepted?: true;
  // It is built again with this note. task: once that is in the spec.
  back?: { note: string; differences?: CompareDifference[]; task?: number };
  // How often it went back.
  round?: number;
};

// A task the runner still has to put in the spec, for this feature. For a screen that goes back it makes the text itself.
// detail: what the failed check said.
export type Adding = {
  id: number;
  sent?: boolean;
  files: string[];
  feature?: string;
  afterStop?: true;
  // As in EngineTask.
  chat?: number;
} & ( // found: by a search, and `under` is what stands under it in the spec.
  | { text: string; detail?: string; found?: true; under?: string[] }
  | { screen: string; note: string; round: number; differences: CompareDifference[] }
  // A plan a search wrote, whose parts become features.
  | FoundPlan
);

// check: only for the check of a feature. A task is merged and saved.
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
  // The weekly usage in percent, at the last event.
  week?: number;
  // It ends, or has ended, at this weekly usage with work left.
  capped?: number;
  check: Check;
  // It waits for nobody: a blocked task is left, and the build ends when nothing else can go on.
  auto?: true;
  // The stop time: no task starts after it, apart from what you ask for then (`afterStop`).
  until?: number;
  // What to look for once your own features are built or wait for you, until the stop time. Without it the build stops.
  more?: string;
  // What happened by the clock, from when it got a stop time.
  night?: NightLine[];
  // The spec names another check command than the one you approved, and the lane waits for your answer.
  ask?: { task: number; line?: string; needs: Needs };
  tasks: EngineTask[];
  // In the order they are built. Every task is in one of them.
  features: EngineFeature[];
  // The spec does not skip the final check: each feature is reviewed, and the build ends with a recap.
  final?: true;
  // The steps after the tasks, in the order they ran, with numbers from STEP_FROM on.
  steps?: EngineTask[];
  screens?: EngineScreen[];
  adding?: Adding[];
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

// One thing that happened. next: the feature the build went on with.
export type NightLine = {
  at: number;
  did: 'started' | 'built' | 'reviewed' | 'asks' | 'failed' | 'looks' | 'small' | 'late' | 'plan' | NightEnd;
  feature?: string;
  next?: string;
};
// found nothing: only in a build from before a search went on until the stop time.
export type NightEnd = 'stop time' | 'weekly limit' | 'found nothing' | 'nothing left' | 'stopped';

export type NewTask = Pick<EngineTask, 'text' | 'files' | 'after' | 'screens'>;

// A feature that comes after the others, with its tasks in the order of the spec.
export type NewFeature<T = NewTask> = Pick<EngineFeature, 'id' | 'name' | 'text'> & { tasks: T[] };

type FromAgent = { task: number; try: number };

// room: how many tasks the usage limits leave room for now. week: the weekly usage in percent.
export type BuildEvent = { at: number; room?: number; week?: number } & (
  | { kind: 'begin' }
  | ({ kind: 'agent_started'; session: string } & FromAgent)
  // The agent took in a message from a start, resume or say command.
  | ({ kind: 'said'; id: number } & FromAgent)
  // busy: a command or helper still runs, or a message waits for the next turn.
  | ({ kind: 'turn_ended'; busy: boolean } & FromAgent)
  // commits: all commits of the task so far, those from before it was sent back included.
  // place: its last subtask, which is done with it.
  | ({ kind: 'task_done'; summary: string; works?: string; commits: string[]; place?: number } & FromAgent)
  // A subtask is checked and committed. next: what its agent is told, as another one follows.
  | ({ kind: 'subtask_done'; summary: string; works?: string; place: number; next: string } & FromAgent)
  // The check of what its agent finished failed, or it could not be committed. The first line says why.
  | ({ kind: 'not_proven'; detail: string } & FromAgent)
  | ({ kind: 'task_blocked'; needs: Needs } & FromAgent)
  // The agent of a step handed in its result. screens: what a review found on them.
  | ({ kind: 'step_done'; out: StepOut; screens?: ComparedScreen[] } & FromAgent)
  // The process is gone: after a stop command, or by a crash or lost connection. passes: trying again can help.
  | ({ kind: 'agent_ended'; session?: string; reason: string; passes: boolean } & FromAgent)
  // The provider cannot resume this session.
  | ({ kind: 'session_lost'; reason: string } & FromAgent)
  // The agent waits for your permission, or without `what` no longer. alone: no other task can run beside it.
  | ({ kind: 'asking'; what?: string; alone?: boolean } & FromAgent)
  | ({ kind: 'silence' } & FromAgent)
  // With a task, its turn was cut off there and its process is gone. Without one, the limit is close.
  | ({ kind: 'limit'; until: number } & Partial<FromAgent>)
  // yours: only you can solve it, such as your own uncommitted changes that are in the way.
  | { kind: 'merge_result'; task: number; ok: boolean; detail: string; yours?: boolean }
  // Of the check of a feature. The first line of `detail` says why it failed, and the rest is the end of its output.
  | { kind: 'check_result'; task: number; ok: boolean; detail: string; yours?: boolean }
  // The spec's check command is not the approved one any more, so nothing was merged or checked.
  | { kind: 'check_changed'; task: number; line?: string }
  // Your answer to that. line: the command you were asked about. run: use it, or else keep the approved one.
  | { kind: 'check_answer'; line?: string; run: boolean }
  | { kind: 'saved'; task: number }
  // These are in the spec now, each under its text. found: the open tasks the spec has after the ones known here.
  | { kind: 'added'; items: { id: number; text: string }[]; found: NewTask[] }
  // You looked at a built screen: it is good, or it goes back with your note.
  | { kind: 'accept'; screen: string }
  | { kind: 'send_back'; screen: string; note: string }
  // What the review `task` found, by its place there: you leave it, or it is fixed again.
  | { kind: 'finding'; task: number; place: number; again: boolean }
  // The build goes on, and ends, without this task.
  | { kind: 'set_aside'; task: number }
  // The same for all of a feature that is not done.
  | { kind: 'leave_out'; feature: string }
  // What the search found and the build made is out of the branch again.
  | { kind: 'removed'; feature: string }
  // What is not built is tried again or started, also after the end. A question still waits for its answer.
  | { kind: 'build_rest' }
  | { kind: 'time' }
  // The server started again, so no agent process is left.
  | { kind: 'restart' }
  // Mekk waits for the running turns before it restarts, or no longer does.
  | { kind: 'restarting'; on: boolean }
  // With a feature that has started everything stops now, and with one that has not, the build stops when it gets there.
  | { kind: 'pause'; afterTask: boolean; feature?: string }
  // Without a feature, the one the build stopped at.
  | { kind: 'resume'; feature?: string }
  | { kind: 'stop' }
  | { kind: 'start_over'; task: number }
  // The runner has put it at the end of the spec's list.
  | ({ kind: 'add_task' } & NewTask)
  // Their tasks are at the end of the spec's list, in this order. screens: those they change that are new to the build.
  // found: a search asked for them, with its id in `adding`.
  | { kind: 'add_features'; features: NewFeature[]; screens?: EngineScreen[]; found?: { id: number; why: string } }
  // The plan of a search could not be added, so it stays a plan.
  | { kind: 'not_joined'; id: number; why: string }
  // null takes the stop time or the search away.
  | { kind: 'set'; atOnce?: number; until?: number | null; more?: string | null }
  | { kind: 'answer'; task: number; text: string }
  | { kind: 'message'; task: number; text: string }
);

export type Command =
  // The only command that sends the task's brief.
  // chat: the session it goes on in, of the task it fixes.
  | { kind: 'start'; task: number; try: number; say: Say[]; chat?: string }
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
  // Puts tasks at the end of the spec's list. After a restart it can come again for the same ones.
  | { kind: 'add'; items: Adding[] }
  // Marks the task in the spec as set aside with the reason, or as open again without one.
  | { kind: 'aside'; task: number; why?: string }
  | { kind: 'finish' };
