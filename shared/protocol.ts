import type { RetryWhy } from './build/build.js';
import type {
  CompareDifference,
  ComparedScreen,
  ComparePicture,
  DesignNote,
  DesignPath,
  DesignScreen,
  DesignState,
  DesignTheme,
  DrawAsk,
} from './build/design.js';
import type { Plan, PlanChoice, PlanDecision, PlanPart, PlanScreen, PlanSubtask, PlanTask } from './build/plan/plan.js';
import type { TurnTokens } from './usage/prices.js';

// until: you put the request off, so it is quiet everywhere before then. deadline: no later time is any use, as the build
// that asks starts nothing new after it.
type Later = { until?: number; deadline?: number };

export type PendingQuestion = Later & {
  id: string;
  kind: 'question';
  questions: Array<{
    question: string;
    header: string;
    multiSelect?: boolean;
    options: Array<{ label: string; description: string; preview?: string }>;
  }>;
};

// What the server found in a command that can't be undone (`server/src/session/cantUndo.ts`). parts: the dangerous parts
// in order, each with its place in `input.command` in UTF-16 units. says: what they do, in words to show as they are.
export type CantUndo = { parts: Array<{ at: number; text: string }>; says: string };

export type PendingPermission = Later & {
  id: string;
  kind: 'permission';
  toolName: string;
  title: string;
  detail?: string;
  input: Record<string, unknown>;
  canAlwaysAllow: boolean;
  confirmFirst?: boolean;
  cantUndo?: CantUndo;
  // For a plan: the chat changed files without asking before it planned, so Allow changes is chosen already.
  changes?: boolean;
};

export type PendingRequest = PendingQuestion | PendingPermission;

export type AgentStatus = 'running' | 'done' | 'failed' | 'stopped';

export type AgentUsage = { tokens: number; toolUses: number; durationMs: number };

export type AgentEvent = {
  id: string;
  kind: 'agent';
  toolUseId: string;
  description: string;
  subagentType: string;
  model: string | null;
  background: boolean;
  prompt: string;
  status: AgentStatus;
  startedAt: number;
  endedAt: number | null;
  progress: string | null;
  usage: AgentUsage | null;
  at: number;
  parent?: string;
  group?: string;
};

export type ReviewState = 'kept' | 'undone';
// back: takes one undo back, so the change is undecided again.
export type ReviewAction = 'keep' | 'undo' | 'back';
// A run of changed lines of a file against its text before the turn, from line `line` of the new text.
// before and after: the unchanged lines around it. name: what it does in a few words, once the server has one.
export type ReviewHunk = {
  line: number;
  del: string[];
  add: string[];
  before?: string[];
  after?: string[];
  name?: string;
  state?: ReviewState;
};
// A created, binary or large file has no hunks and is decided as a whole; binary ones can only be kept, and so can a
// large one that is not new. lines: the text of a created file that is not large.
export type ReviewFile = {
  path: string;
  hunks: ReviewHunk[];
  created?: boolean;
  binary?: boolean;
  large?: boolean;
  lines?: string[];
  name?: string;
  state?: ReviewState;
};

export type ChatEvent =
  | {
      id: string;
      kind: 'user';
      text: string;
      at: number;
      stopping?: boolean;
      queued?: boolean;
      voice?: boolean;
      // Sent while the agent was working and read at its next step: it joins the running turn.
      midTurn?: boolean;
      // While it is queued: it can be taken back with `unqueue`, also when the agent was already handed it.
      removable?: boolean;
      // It was read before you removed or changed it, so it stays.
      alreadyRead?: boolean;
    }
  | { id: string; kind: 'assistant'; text: string; streaming: boolean; at: number; parent?: string }
  | {
      id: string;
      kind: 'tool_use';
      name: string;
      input: Record<string, unknown>;
      // What it did in plain words. `doing` says the same while it runs, for the tool of an MCP server.
      summary: string;
      doing?: string;
      at: number;
      parent?: string;
      agent?: string;
    }
  | {
      id: string;
      kind: 'tool_result';
      toolUseId: string;
      text: string;
      // The text is only the first part of the output. GET /api/chat/output has all of it.
      cut?: boolean;
      isError: boolean;
      at: number;
      parent?: string;
      stopped?: boolean;
    }
  | {
      id: string;
      kind: 'result';
      costUsd?: number | null;
      text: string;
      tokens?: TurnTokens;
      isError: boolean;
      at: number;
      model?: string | null;
      // You pressed Stop. Send now and a message sent with stop end a turn without it.
      stopped?: boolean;
    }
  | {
      id: string;
      kind: 'system';
      text: string;
      at: number;
      error?: boolean;
      reset?: number;
      from?: string;
      // A chat that goes on from a reply of another one starts here.
      starts?: true;
      // The id of the prompt this says was not sent. The apps stop drawing it.
      unsent?: string;
    }
  | { id: string; kind: 'status'; text: string; at: number; done?: string; next?: string[] }
  // undoneAt: the last undo whose copy can still be brought back, for 30 days. back: how many changes came back.
  | {
      id: string;
      kind: 'review';
      files: ReviewFile[];
      result?: string;
      undoneAt?: number;
      back?: number;
      at: number;
    }
  // dir: the tool needs this folder, so allowing adds it to the chat instead of a permission rule.
  | { id: string; kind: 'blocked'; rule: string; reason: string; allowed: boolean; dir?: string; at: number }
  // The first line of a top-level thinking block.
  | { id: string; kind: 'thinking'; text: string; at: number }
  | AgentEvent;

// The Claude login a chat runs on: the main one, or a second one to fall back to.
export type Account = 'main' | 'alt' | 'alt2';
// The labels are replaced at startup by the ones in ~/.mekk/settings.json.
export const ACCOUNT_LABEL: Record<Account, string> = { main: 'Account 1', alt: 'Account 2', alt2: 'Account 3' };
// Display names on the Usage page.
export const ACCOUNT_NAME: Record<Account, string> = { main: 'Personal', alt: 'Work', alt2: 'Enterprise' };
// What GET /api/usage returns: per account, the latest limits, 7 days of window percents and tokens per local day.
export type UsageExtra = {
  enabled: boolean;
  limit: number | null;
  used: number | null;
  pct: number | null;
  currency: string | null;
};
export type UsageLatest = {
  at: number;
  fiveHour?: UsageWindow;
  week?: UsageWindow;
  models: (UsageWindow & { name: string })[];
  extra?: UsageExtra;
};
export type UsageDay = { day: string; input: number; output: number; cacheWrite: number; cacheRead: number };
export type UsageAccount = {
  account: Account | 'codex';
  name: string;
  latest: UsageLatest | null;
  series: { at: number; fiveHour?: number; week?: number }[];
  days: UsageDay[];
};
export type UsageReport = { accounts: UsageAccount[] };
// The account each hub profile runs on.
export const PROFILE_ACCOUNT = { work: 'alt', personal: 'main' } as const;
// Accounts only picked by hand, never for new chats or after a usage limit.
export const ACCOUNT_NOTE: Partial<Record<Account, string>> = { alt2: 'Only picked by hand' };
// What the clients read from /api/settings: the features that are on and the account labels.
export type PublicSettings = {
  deploy: boolean;
  accountLabels: Record<Account, string>;
  providers?: ProviderOption[];
  personalRoot?: string;
  roots?: string[];
  defaultProvider?: Provider;
  featureUse?: boolean;
  hiddenFeatures?: string[];
  // The name this Mac shows instead of its hostname; empty uses the hostname.
  macLabel?: string;
};

// GET /api/apk/version: the newest phone APK on this Mac or its peers (versionCode null when none is built) and whether
// one of them is building.
export type ApkVersion = {
  versionCode: number | null;
  versionName: string | null;
  commit: string | null;
  building: boolean;
};

// What runs a chat: the Claude login, Claude Code on OpenRouter models, or the Codex CLI on a ChatGPT plan.
export type Provider = 'claude' | 'openrouter' | 'codex';
// A provider a new chat can pick; a disabled one says what is missing.
// modelSet: providers with the same model ids share it (Claude and OpenRouter), so clients keep model lists per set without knowing names.
export type ProviderOption = { id: Provider; label: string; modelSet: string; enabled: boolean; note?: string };

// Share of the Claude plan's 5-hour and weekly limits used, from the CLI's usage API.
export type UsageWindow = { pct: number; resetsAt: number | null };
export type PlanUsage = { fiveHour: UsageWindow | null; week: UsageWindow | null };

// Where a chat's edits go: its own worktree's branch, or the shared folder's. dirty and ahead are left out when 0.
export type ChatTreeInfo = { branch: string; shared?: true; dirty?: number; ahead?: number };

export type AgentRuntime = 'claude-sdk' | 'codex-app-server' | 'openrouter-native';

// The memories a chat was told from `at` on, by id. An answer had those of the last one before it.
export type ToldAt = { at: number; ids: string[] };

export type SessionInfo = {
  runtime?: AgentRuntime;
  id: string;
  sessionId: string | null;
  model: string | null;
  effort: Effort | null;
  cwd: string;
  // The worktree the agent last edited in when it is not the chat's folder; the code pane shows it. null once it is back.
  workDir?: string | null;
  // Not set outside git.
  tree?: ChatTreeInfo | null;
  // The plan written or changed last in this chat, for GET /api/build/plan.
  plan?: { slug: string; at: number };
  running: boolean;
  permissionMode: string | null;
  // Changed files are reviewed after each turn.
  review?: boolean;
  // The Claude output style the next turn uses; unset is Default.
  outputStyle?: string;
  apiKeySource: string | null;
  models: Array<{
    value: string;
    displayName: string;
    description?: string;
    efforts?: string[];
    defaultEffort?: string;
  }>;
  commands: Array<{ name: string; description: string }>;
  cache: CacheInfo | null;
  context: number | null;
  // The model's context window in tokens, when the agent reports it.
  contextWindow?: number | null;
  compacting: boolean;
  stopping: boolean;
  // The queued messages wait for Send now, or go by themselves after the usage limit resets at `until`.
  queueHeld?: { until: number | null } | null;
  mcp: McpServer[];
  pr: number | null;
  account: Account;
  accounts: Account[];
  usage?: PlanUsage | null;
  provider?: Provider;
  capabilities?: Capabilities;
  // The files the agent reads as instructions, the first being the repo's.
  instructionFiles?: string[];
  // The shell line that continues the chat in the provider's own CLI; null when it has none.
  resumeCommand?: string | null;
  // Shell commands the agent left running in the background, and the finished ones until the user clears them.
  shells?: BackgroundShell[];
  // The running turn: when it began and the output tokens the model has streamed in it so far.
  turn?: TurnMeter | null;
  // What fills the context window, read when a client opens the context panel.
  contextUsage?: ContextUsage | null;
  // Folders the agent may use besides the chat folder.
  dirs?: string[];
  told?: ToldAt[];
  // The chat's folder is gone or the chat is archived: the transcript shows, nothing can be sent.
  readOnly?: boolean;
  // Set while the chat is archived. until: when it is deleted for good, not there for one that stays.
  archived?: { until?: number } | null;
  // The chat went back to before this message, and nothing was sent since, so Undo brings back what was there. files: how
  // many of them changed back.
  wentBack?: { id: string; text: string; files: number } | null;
};

// The context window by category: kind used is in the window, buffer the auto-compact reserve, free what is left.
export type ContextUsage = {
  total: number;
  max: number;
  rows: Array<{ id: string; name: string; tokens: number; kind: 'used' | 'buffer' | 'free' }>;
};

export type TurnMeter = { startedAt: number; tokens: number };

// endedAt is set once the command has finished; command and output (its last lines) come with it.
export type BackgroundShell = {
  toolUseId: string;
  label: string;
  startedAt: number;
  endedAt?: number;
  command?: string;
  output?: string;
  failed?: boolean;
  stopped?: boolean;
  exitCode?: number;
  // It runs until it is stopped, such as a dev server, so the chat does not wait for it.
  stays?: true;
};

export type SessionUpdate = Omit<SessionInfo, 'commands' | 'mcp' | 'told'> &
  Partial<Pick<SessionInfo, 'commands' | 'mcp' | 'told'>>;

// What the agent behind a chat supports.
export type Capabilities = {
  steering?: boolean;
  attachments?: boolean;
  builds?: boolean;
  rewind: boolean;
  mcp: boolean;
  mcpEdit: boolean;
  connectors: boolean;
  effort: boolean;
  stopTask: boolean;
  subagents: boolean;
  forkAt: boolean;
  contextUsage: boolean;
  addDir: boolean;
};

// What a file rewind to before a prompt would change, paths relative to the chat folder.
export type RewindPreview =
  | { files: string[]; insertions: number; deletions: number; note?: string }
  | { error: string };

export const BIG_BRO = 'big-bro';

export type RoundOutcome = 'done' | 'progress' | 'blocked' | 'question' | 'quiet' | 'failed';
export type RunOp = 'stop' | 'pause' | 'resume';
export type Round = {
  n: number;
  at: number;
  outcome: RoundOutcome;
  line: string;
  tokens?: TurnTokens;
  sessionId?: string;
  // The spec task a build's round worked on.
  task?: string;
};

export type TaskCommit = { hash: string; subject: string };
// task: its text in the spec. why: the reason there is no commit.
export type TaskProof = { task: string; commits: TaskCommit[]; why?: string };
// The final check of a build. result: what the recorded command gave, none when it did not run. A finding or a failed
// command that became a task has its text in task. again: the command ran once more after those tasks.
export type FinalCheck = {
  result: 'passed' | 'failed' | 'none';
  findings: { text: string; serious: boolean; task?: string }[];
  fixes: number;
  again?: boolean;
  // Screens went back from Compare since, so the command runs once more at the end.
  stale?: boolean;
};

// One build or scheduled coding job: sessionId is the Claude session (stable across restarts), chatId the live chat now running it.
// A comment on a paragraph of a spec.
export type SpecComment = { about: string; text: string };

export type ChatRun = {
  id: string;
  kind: 'job' | 'build';
  sessionId: string;
  chatId: string;
  title: string;
  what: string;
  startedAt: number;
  endedAt: number | null;
  state: 'running' | 'paused' | 'done';
  why: string;
  round: number;
  max: number;
  nextAt: number | null;
  provider?: Provider;
  tokens?: TurnTokens;
  rounds: Round[];
  asked?: boolean;
  needsYou: boolean;
  cwd?: string;
  jobId?: string;
  branch?: string;
  repo?: string;
  worktree?: string;
  paseo?: boolean;
  review?: 'pending';
  pr?: string;
  // A build run: its spec, the stop time of Keep going, auto (no approval), the step it is on, "3 of 7" tasks done and the first open task.
  spec?: string;
  // When the spec file or a task's step last changed, so clients read the build flow again.
  specAt?: number;
  until?: number | null;
  // Looks for more work when all is built before the stop time.
  more?: boolean;
  auto?: boolean;
  phase?: 'spec' | 'design' | 'task' | 'more' | 'check' | 'compare' | 'recap';
  // The design step: its folder in .mekk/designs and the path of the build, null until one is picked.
  // at: when the folder or its state last changed, so clients read it again.
  design?: { slug: string; path: DesignPath | null; at: number };
  clearing?: boolean;
  pausing?: boolean;
  idle?: number;
  progress?: string;
  task?: string;
  // The task last sent and how many times in a row, not counting tries that were cut off.
  sent?: { task: string; times: number };
  // The commit the open task started from, and the tasks ticked before it without a proof of their own.
  // asked: the agent was asked once for the proof of a task it ticked.
  work?: { head: string; known: string[]; asked?: boolean };
  // What each ticked task has to show.
  proofs?: TaskProof[];
  // The step of each task a helper took, by its place in the spec, and that helper's tool call.
  steps?: Record<number, { helper: string; step: 'build' | 'test' | 'evaluate' | 'merge' }>;
  // The commit the run started from.
  base?: string;
  // Every session of the run, one per task: their helpers' worktrees go once merged.
  sessions?: string[];
  check?: FinalCheck;
  // Why the open task goes again, for its next brief.
  retry?: RetryWhy;
  // Waits for a passing failure since the last turn that went well.
  retries?: number;
  // Helper agents the last task brief allowed, besides the build chat.
  helpers?: number;
  // The number of helpers you set for the build; without it a task gets at most 1.
  setHelpers?: number;
  // A build on the engine. Its chat is the one that started it, and GET /api/build/run has all of it.
  engine?: true;
  // Your comments on the spec that are not sent yet, and why Build all waits for them.
  comments?: SpecComment[];
  waits?: string;
};

// What a task or a build asks you, with what each answer leads to. Without answers you write one.
// command: what it wants to run, always whole.
export type BuildNeeds = {
  text: string;
  example?: string;
  command?: string;
  answers?: { text: string; result: string }[];
};

// One thing a build waits for you with. No answer is chosen in advance, and nothing runs without one.
// check: the check command, answered with `check`, where the first answer runs `line`.
// task, step: a blocked one, answered with `answer`.
// request: a permission or question of the agent of `task`. It waits in the chat's `pending` under the id `request` and
// is answered there, with a `permission` or `question` command.
export type BuildQuestion =
  | { kind: 'check'; line?: string; needs: BuildNeeds }
  | { kind: 'task' | 'step'; task: number; needs: BuildNeeds }
  | { kind: 'request'; task: number; request: string; needs: BuildNeeds };

// One thing that could stop a build at night, asked before it starts. Answered with `settle` of PlanAct.
// check: a check command no build of this project has run. command: one a task will ask permission for. question: what the
// plan leaves for you, which also takes an answer in your own words.
export type BuildNightQuestion = {
  id: string;
  kind: 'check' | 'command' | 'question';
  // The task that needs it, by its place, and its part.
  task?: number;
  part?: string;
  needs: BuildNeeds;
};

// One agent session of a task. Without `end` it is the one that works on it, or goes on with it later.
export type BuildTry = {
  n: number;
  start: number;
  end?: number;
  // replaced: you pressed Start over. lost: the provider could not resume the session.
  result?: 'done' | 'lost' | 'replaced' | 'stopped';
};

// Why something was not built, and what can be done about it.
export type BuildNotBuilt = {
  why: string;
  // When it can go on: the usage limit resets then. Without it that can be now, or the time is not known.
  from?: number;
  // You left it out. Without it the row says "Not built".
  out?: true;
  // With `out`: it was built, and you had it taken out again. The row says "Removed".
  removed?: true;
  // What you can do about it, as acts of BuildAct. build_rest is not there at the weekly limit, nor for what waits for
  // your answer or comes after something you left out.
  acts: ('build_rest' | 'set_aside')[];
};

export type BuildTask = {
  // Its place in the spec's list, from 1.
  n: number;
  text: string;
  // What it does and how it is checked, in markdown, when the spec says so.
  what?: string;
  done?: string;
  // The pieces its one agent builds in this order. done: that one is committed.
  subtasks?: (PlanSubtask & { done: boolean })[];
  // ready: its agent is done, and it waits for its merge. aside: you set it aside, and an answer or Start over takes it back.
  // paused: its agent goes on after Resume.
  state: 'waiting' | 'building' | 'paused' | 'ready' | 'merging' | 'blocked' | 'aside' | 'done';
  // Why it waits, such as "It comes after task 2".
  why?: string;
  after?: number[];
  files: string[];
  // Why it is blocked.
  needs?: BuildNeeds;
  // It failed or you left it out, or the build ended before it.
  notBuilt?: BuildNotBuilt;
  // It mends what the check, the review or you found wrong. task: the one whose screen it is, whose row says Fixing.
  fix?: { task?: number };
  // What its agent says it did, and what you can do now.
  summary?: string;
  works?: string;
  commits: string[];
  tries: BuildTry[];
  // A permission request of its agent waits in the chat's `pending`, under this id. Answer it there, with a command.
  request?: string;
};

// The steps after the tasks: for each feature the check command and a review of its code and its built screens, and at the
// end of the build what you have now. look: a search for more work before the stop time. compare: only in a build from before the review looked at the screens.
export type StepKind = 'check' | 'review' | 'compare' | 'recap' | 'look';
export type BuildStep = {
  // Over 1000. It opens as a task does, with GET /api/build/run/task, apart from the check, which has no agent.
  n: number;
  kind: StepKind;
  // The id of the feature a check or review is about.
  feature?: string;
  // Such as "The review".
  name: string;
  state: 'running' | 'blocked' | 'done';
  // Why it gave no result.
  problem?: string;
  // How the command of a check ended, once it is done.
  result?: FinalCheck['result'];
  // The check waits for you: `answer` runs it again, `set_aside` goes on without it.
  needs?: BuildNeeds;
  tries: BuildTry[];
  request?: string;
};

// A screen the build changes, from its drawing to the real one.
export type BuildScreen = Pick<DesignScreen, 'id' | 'name' | 'app' | 'change' | 'why'> & {
  // The part it belongs to, by id.
  part?: string;
  // The tasks that change it.
  tasks: number[];
  // The approved drawing. All `file`s here are a `name` for GET /api/build/run/file?chat=&run=&name=.
  drawing?: { version: number; file: string; states: DesignState[] };
  // Pictures from before the build, for a change without a drawing.
  before?: { theme: DesignTheme; file: string }[];
  // The real screen, which takes the place of the drawing. A new picture keeps its file name, so read it again when `at`
  // changes. It is the finished one when `compared` is there, or when every task in `tasks` is done.
  real?: { at: number; pictures: ComparePicture[] };
  // What the review found beside the drawing, with x and y in percent of the picture. problem: why pictures are missing.
  compared?: { differences: CompareDifference[]; problem?: string };
  // You said Good. No build waits for it.
  accepted?: true;
  // It is built again with this note and what the review found. task: once the build has it.
  back?: { text: string; differences: CompareDifference[]; task?: number };
};

// What is still wrong with one feature once the build is over. The act `problem` leaves it or tries again.
export type BuildProblem = {
  id: string;
  // Each in one sentence.
  texts: string[];
  serious: boolean;
  feature?: string;
  // Only from an older server: the task whose screen it is.
  task?: number;
};

// What the end of a build says. A build that ended without a recap, such as one you stopped, has what the server knows.
export type BuildResult = {
  // What you can do now, by part you asked for. aside: nothing of the part is done.
  parts: { id: string; name: string; state: 'done' | 'partly' | 'aside'; now?: string; try?: string }[];
  // What the build found by itself, apart from what you asked for, with why. plan: it is only a plan, with this slug, and
  // `now` says what it would do. aside: nothing of it is there, as when you left it out or removed it.
  found: {
    id: string;
    name: string;
    why: string;
    state: 'done' | 'partly' | 'aside' | 'plan';
    plan?: string;
    now?: string;
    try?: string;
  }[];
  // Left for you. task: one that is not done.
  left: { title: string; detail?: string; task?: number }[];
  check: { result: FinalCheck['result']; command?: string };
  // What the review checked, in one or two sentences.
  checked?: string;
  unchecked: string[];
  // Problems nobody fixed: what the reviews found, and where a screen still differs from its drawing.
  findings: { text: string; serious: boolean }[];
};

// done: built, checked and reviewed. waiting: not started, or left when the build ended. paused: the build stops there until you press Resume.
export type FeatureState = 'waiting' | 'running' | 'paused' | 'done';

// One feature of a build, which comes from a part of its plan. They are built one after the other, in this order.
export type BuildFeature = {
  id: string;
  // Empty for the only one of a build from a spec without a plan.
  name: string;
  // What it does.
  text?: string;
  state: FeatureState;
  // How many of its tasks are done, and the places of all.
  done: number;
  tasks: number[];
  // The ids of its screens, whose drawings are in the build's `screens`.
  screens: string[];
  // What you can do now.
  works: string[];
  // The build found it by itself, for this reason. plan: a new feature or layout that stayed a plan. It has
  // no tasks, and GET /api/build/plan gives it by this slug.
  found?: { why: string; plan?: string };
  // Part of it is not built. The reason is that of its first task that failed, else of the first that is left.
  notBuilt?: BuildNotBuilt;
};

// What happened in a build with a stop time. feature: the one it is about. look: it is about the search for more work.
export type BuildNightLine = { at: number; text: string; feature?: string; look?: true };

export type BuildDecision = { at: number; task?: number; did: string; why: string };

// A build in the switch above the parts.
export type BuildSummary = {
  id: string;
  title: string;
  // waiting: another build of the chat goes first. pausing: it pauses after the tasks that run.
  state: 'waiting' | 'running' | 'pausing' | 'paused' | 'stopped' | 'done';
  needsYou: boolean;
  done: number;
  total: number;
  startedAt: number;
  endedAt?: number;
};

// GET /api/build/run?chat=&run=: a build of the chat on the engine; without `run` the one that goes on now, else the
// newest. null without one. Read it again when the run's `specAt` changes.
export type BuildView = BuildSummary & {
  // Every build of the chat, oldest first.
  builds: BuildSummary[];
  spec: string;
  // The slug of its plan, for GET /api/build/plan.
  plan?: string;
  // The commit it started from, once a task has.
  base?: string;
  // One line: what runs and what comes next.
  now: string;
  // In a build with a stop time: why it ended, paused or waits, or what it still builds after that time. Without it the
  // build runs until `until`.
  why?: string;
  // The weekly limit is reached, until `from` when that is known. `send_back` and `build_rest` are refused, so show neither.
  full?: { from?: number };
  // Its features.
  parts: BuildFeature[];
  tasks: BuildTask[];
  // The places of the tasks that run, and of those that start next.
  running: number[];
  next: number[];
  // Only a build with a design has screens.
  screens: BuildScreen[];
  // Newest last. A build whose spec skips the final check has only reviews of its drawn screens.
  steps: BuildStep[];
  problems: BuildProblem[];
  // Once the build has ended or was stopped. It is gone while the build goes on again.
  result?: BuildResult;
  // The check command needs you: the spec names `line`, or none. The first answer runs it, the second keeps to `check`.
  ask?: { line?: string; needs: BuildNeeds };
  check?: string;
  until?: number;
  // What it looks for when all is built before the stop time. Without it the build stops then.
  more?: string;
  // What happened by the clock, oldest first, in a build with a stop time.
  night?: BuildNightLine[];
  // It has a stop time and its Mac runs on the battery now. The Mac is kept awake, but the battery can run out.
  battery?: true;
  auto?: true;
  helpers: number;
  // Everything that waits for you, in the order to show it: the check command, then the tasks and steps by their place.
  // Also what was left open when the build ended. One of kind `task` without answers failed, and has `notBuilt` too.
  questions: BuildQuestion[];
};

// GET /api/build/run/history?chat=&run= answers BuildDecision[], oldest first.
// GET /api/build/run/task?chat=&run=&task=&try=&before=&limit=: what the task's agent did, paged as /api/chat/events.
// Without `try` the last one.
// session: the one it is of, which GET /api/chat/output reads a step's whole output from.
export type BuildTranscript = { events: ChatEvent[]; earlier: number; session?: string };

// POST /api/build/run?chat=&run=, answered with { ok: true }, or 409 with the reason.
export type BuildAct =
  // The answer to a blocked task. One that is answered already says so.
  | { op: 'answer'; task: number; text: string }
  // Goes to the task's agent, in its own session.
  | { op: 'message'; task: number; text: string }
  // The answer to `ask`. line: the one you were asked about. run: use it.
  | { op: 'check'; line?: string; run: boolean }
  // Good: the built screen is right.
  | { op: 'good'; screen: string }
  // Send back: a new task gets your note and what the review found, also after the build has ended. A screen without a
  // difference needs a note.
  | { op: 'send_back'; screen: string; text: string }
  // Leave what is wrong with a feature (`problems`) as it is, or have it fixed, after the build has ended.
  | { op: 'problem'; id: string; again: boolean }
  // Leave it out: the build goes on and ends without this task, or without what is not done of this feature. Also after
  // the end. A plan the build found by itself is left out the same way. Name one of the two.
  | { op: 'set_aside'; task?: number; feature?: string }
  // Take out what the build found by itself and has built: one commit without its changes, on the build's branch. Refused
  // while an agent works or when later work changed the same lines.
  | { op: 'remove'; feature: string }
  // The build goes on with everything it did not build, also after the end. What failed is tried again. What you left out,
  // and what waits for your answer, stays as it is.
  | { op: 'build_rest' }
  // A new agent for the task.
  | { op: 'start_over'; task: number }
  | { op: 'add'; text: string; files?: string[] }
  // A feature that comes after the ones there, with its tasks in the order they are built.
  | { op: 'add_feature'; name: string; text: string; tasks: { text: string; files?: string[] }[] }
  // now: stop the agents that work. Without it the build pauses after the tasks that run. With a feature that has started
  // the agents always stop, and one that has not stops the build when it gets there.
  | { op: 'pause'; now?: boolean; feature?: string }
  // Without a feature, where the build stopped.
  | { op: 'resume'; feature?: string }
  | { op: 'stop' }
  // until: HH:MM, or null for none. more: what to look for when all is built before then, or null to stop.
  | { op: 'set'; helpers?: number; until?: string | null; more?: string | null };

// GET /api/build/design: the design of a chat's newest build, null without one. Read again when the run's `design.at` changes.
export type BuildDesign = {
  // The build's run; its state, why and nextAt say what it waits for.
  run: string;
  slug: string;
  title: string;
  at: number;
  // choose: the card with the three paths waits.
  step: 'choose' | 'design' | 'spec' | 'build' | 'compare' | 'done';
  // The path the rules or you picked, null when the list of screens could not be read. reason: "3 new screens, 1 new layout".
  path: DesignPath | null;
  reason: string;
  screens: BuildDesignScreen[];
  // The version on show, which your next message changes.
  shown?: { screen: string; version: number };
  // The versions being drawn while the run is running. While it is paused, those its last turn did not finish: Resume tries again.
  drawing?: { screen: string; version: number }[];
};

export type BuildDesignScreen = DesignScreen & {
  // Whether this build designs it; a small change has no versions and nothing to approve.
  designed: boolean;
  versions: BuildDesignVersion[];
  approved?: number;
  // Approved by a build that does not wait for you.
  unseen?: boolean;
  // Pinned and not sent yet, on the version each belongs to.
  notes: { version: number; notes: DesignNote[] }[];
  // The `name` of the reference's picture for GET /api/build/design/file.
  picture?: string;
  // The rest is Compare. Built without an approved design: shown as "Not designed", and it waits for you as the others do.
  undesigned?: boolean;
  // The built screen: each picture's `file` is a `name` for GET /api/build/design/file, x and y of a difference are
  // percent of the picture, and `problem` says why pictures are missing. Absent until the screen was compared, also
  // while one that went back is built and compared again.
  built?: Omit<ComparedScreen, 'id'>;
  // Your answer is asked: Looks right or Send back. A small change never waits.
  waits?: boolean;
  accepted?: boolean;
  // Sent back with this note, and not started yet because other screens wait. Another answer still replaces it.
  back?: { text: string };
  // The screen from before the build, for a change without a design. `file` is a `name` for the same route.
  beforeBuild?: { theme: DesignTheme; file: string }[];
};

export type BuildDesignVersion = {
  version: number;
  at: number;
  summary: string;
  // The states that have a button.
  states: DesignState[];
  // The `name` for GET /api/build/design/file.
  file: string;
  // Why it cannot be shown or approved: gone or too large.
  problem?: string;
};

// POST /api/build/design, answered with { ok: true } once the build has taken it.
export type DesignAct =
  | { op: 'path'; path: DesignPath }
  | { op: 'show'; screen: string; version: number }
  // The unsent notes of one version, in place of those kept before.
  | { op: 'notes'; screen: string; version: number; notes: DesignNote[] }
  // Asks for the next version of this screen. Without notes, the unsent ones of that version go along.
  | ({ op: 'send'; screen: string; version: number } & Pick<DrawAsk, 'text'> & Partial<Pick<DrawAsk, 'notes'>>)
  | { op: 'approve'; screen: string; version: number }
  // Compare: Looks right, and Send back with your note, which a screen without differences needs. The build goes on once
  // every screen that waits has an answer.
  | { op: 'accept'; screen: string }
  | { op: 'back'; screen: string; text: string };

// GET /api/build/plan: the plan of a chat's build, null without one. `slug` in the query names one, else it is the newest.
// Read again when the session's `plan.at` changes.
export type BuildPlan = Omit<Plan, 'parts' | 'decisions' | 'choices' | 'details'> & {
  at: number;
  // What Build all sends back, so it only ever approves the plan on show.
  rev: string;
  // The path of the full spec in the project.
  spec: string;
  parts: BuildPlanPart[];
  // Every decision with its reason, also those of an older plan that has them as choices.
  decisions: PlanDecision[];
  // Only an older plan has any. asked: the option you picked that the plan, its drawings and the spec do not have yet.
  choices: (PlanChoice & { asked?: string })[];
  // What its build would look for with Find more work, for you to change.
  more: string;
  // How many tasks there are.
  tasks: number;
  // No build of this project was started with this check command before, so it stands whole above Build all.
  newCheck?: boolean;
  // What Build overnight still has to ask, in this order and one at a time. Build all by day does not need it.
  before: BuildNightQuestion[];
  // This Mac runs on its battery now, which can run out during a night. Gone once the build has started.
  battery?: true;
  // Why Build all has to wait.
  waits?: string;
  approved?: boolean;
  // Its build has started, so it no longer changes.
  started?: boolean;
};
export type BuildPlanPart = Omit<PlanPart, 'screens' | 'tasks'> & {
  screens: BuildPlanScreen[];
  tasks: BuildPlanTask[];
};
// n: its place in the spec's list, which is the order they are built in.
export type BuildPlanTask = PlanTask & { n: number };
// The versions, unsent notes and pictures are those of the design step. Files, `now` included, are a `name` for
// GET /api/build/plan/file with the same `chat` and `slug`. A new screen has no `now`.
export type BuildPlanScreen = PlanScreen &
  Pick<BuildDesignScreen, 'versions' | 'notes' | 'picture'> & {
    // The version of the plan, none for a small change without a drawing.
    version?: number;
  };

// POST /api/build/plan, with `chat` and `slug` in the query, answered with { ok: true }.
export type PlanAct =
  // Another option of a choice. The agent then changes the plan, its drawings and the spec in one step.
  | { op: 'choose'; choice: string; option: string }
  // Asks for a change to a part or, with a screen, to its drawing. Without notes, the unsent ones of that version go along.
  | { op: 'change'; part?: string; screen?: string; text: string; notes?: DesignNote[] }
  // The unsent notes of one version, in place of those kept before.
  | { op: 'notes'; screen: string; version: number; notes: DesignNote[] }
  // The answer to one of `before`: the text of one of its answers, or your own words for a question.
  | { op: 'settle'; question: string; answer: string }
  // Build all: the drawings, the tasks, the decisions and the check command together. night: Build overnight, which is
  // refused while `before` has something, with the stop time as HH:MM. more: look for this when all is built before then, else the build stops.
  | { op: 'approve'; rev: string; night?: { until: string; more?: string } };

export type McpProp = {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  default?: unknown;
  title?: string;
  maxLength?: number;
};
export type McpSchema = { type?: string; properties?: Record<string, McpProp>; required?: string[] };
export type McpTool = {
  name: string;
  title?: string;
  description?: string;
  readOnly?: boolean;
  destructive?: boolean;
  inputSchema?: McpSchema;
};

export type McpServer = {
  name: string;
  status: string;
  scope?: string;
  type?: string;
  command?: string;
  env?: string[];
  version?: string;
  ms?: number;
  error?: string;
  tools?: McpTool[];
};

export type McpConfigEntry = {
  name: string;
  scope: 'user' | 'local' | 'project';
  type: string;
  command?: string;
  env?: string[];
};

export const MCP_BAD = ['failed', 'needs-auth'];

export type ConnectorStatus = 'connected' | 'needs-auth' | 'off' | 'failed';
export type Connector = {
  id: string;
  name: string;
  status: ConnectorStatus;
  enabled: boolean;
  signInUrl?: string;
  icon?: string;
};
// account: the Claude account a group of claude.ai connectors belongs to.
export type ConnectorGroup = { label: string; account?: string; connectors: Connector[] };

export type CacheInfo = { at: number; ttlMs: number; readTokens: number; writeTokens: number };

export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk'] as const;

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export type Effort = (typeof EFFORT_LEVELS)[number];

export const ROW_WINDOW = 150;

export type ServerState = {
  session: SessionInfo;
  status: string;
  events: ChatEvent[];
  pending: PendingRequest[];
  recentFiles: string[];
  // Events left out of a tail init; absent when the state is full.
  earlier?: number;
};

export type Finding = {
  file: string;
  line: number;
  summary: string;
  failure?: string;
  category?: string;
  verdict?: string;
  weight?: 'serious' | 'small';
  // The lines around it as they were when it was found, from line `start`.
  code?: { start: number; lines: string[] };
};
// What /code-review reported for a PR number or the working tree ("local") of one repo, the most serious first.
// `findings` has those that wait for you, `done` counts those of this review you left or sent to be fixed, and `chat`
// is set for the chat that did the review.
export type ReviewFindings = {
  repo: string;
  target: string;
  at: number;
  findings: Finding[];
  done?: number;
  chat?: string;
};

export type ServerMessage =
  | { type: 'init'; state: ServerState; boot?: number; protocol?: string }
  | { type: 'findings'; review: ReviewFindings }
  | { type: 'event'; event: ChatEvent }
  // Text added to a streaming assistant event that starts at `offset` of its text; the finished event follows in full.
  | { type: 'append'; id: string; offset: number; text: string }
  | { type: 'status'; text: string }
  | { type: 'pending'; request: PendingRequest }
  | { type: 'resolved'; id: string }
  | { type: 'file_changed'; path: string; source: 'tool' | 'watcher' }
  // The chat's open_file tool: show this file (relative to the chat's folder, or absolute) in the editor.
  | { type: 'open_file'; path: string; line?: number }
  // A merge into the SessionInfo the client holds: `commands` and `mcp` are left out while unchanged since the last update. `init` carries them whole.
  | { type: 'session'; session: SessionUpdate }
  | { type: 'live'; chats: LiveChat[] }
  | { type: 'runs'; runs: ChatRun[] }
  // A chat was opened, marked as unread or ended a turn: the marks of its row in the saved list.
  | { type: 'seen'; sessionId: string; unseen: boolean; failed: boolean }
  // A chat was pinned or muted on some device: the sessions of all of them.
  | { type: 'pins'; pins: string[]; mutes: string[] }
  | { type: 'attention'; items: AttentionItem[] }
  | { type: 'restarting'; waitingOn?: RestartWait[] }
  | { type: 'restart_cancelled'; text: string }
  // A new phone APK is ready at /api/app.apk (server/src/integrations/appUpdate/apkShare.ts); the phone app installs it.
  | { type: 'app_update' }
  // A version of a sketch on the Board is being drawn, was drawn or failed: read GET /api/board/sketch again.
  | {
      type: 'sketch';
      card: string;
      slug: string;
      screen: string;
      version: number;
      state: 'drawing' | 'done' | 'failed';
    }
  // To one phone app: set this alarm. The phone answers with phone_alarm_result.
  | { type: 'phone_alarm'; id: string; time: string; day?: string; label?: string }
  // To the app that shows this chat: which page is open beside it. It answers with look_at_page_result.
  | { type: 'look_at_page'; id: string; chat: string; picture?: true }
  | { type: 'error'; text: string };

export type BusyWhy = 'turn running' | 'background agent' | 'build task running' | 'waiting for approval';
// A chat a pending restart waits on.
export type RestartWait = { id: string; title: string; why: BusyWhy };

export type LiveAgent = { id: string; description: string; type: string; group?: string; startedAt: number };

// A message of the whole chat with every word of a search, as GET /api/chat/find?chat=&q= returns them, oldest first. text is
// one line of it around the first word. GET /api/chat/events?chat=&around=<id> returns the messages around it, and after=<id>
// those that come next, both with how many are earlier and later.
export type FindHit = { id: string; who: 'user' | 'assistant'; text: string; at: number };

// The first message of a day, as GET /api/chat/days?chat=&zone= returns them for a time zone, newest day first.
export type ChatDay = { id: string; at: number };

// One row of All work of a chat: an agent, a command, a side chat or build it started, or an earlier part of the chat from
// before a /clear. id is the tool call of the first two and the session of the others.
export type WorkRow = {
  id: string;
  kind: 'agent' | 'command' | 'side' | 'build' | 'earlier';
  title: string;
  state: 'needs' | 'running' | 'failed' | 'stopped' | 'done';
  startedAt: number;
  endedAt?: number;
  // The open chat of a side chat or build.
  chat?: string;
  // It can be stopped on its own: with `stop_task`, or `interrupt` in its chat.
  stop?: true;
};

// The page of a row, as GET /api/chat/work/page returns it. A command has its output, the others what was said and done.
export type WorkPage = {
  row: WorkRow;
  command?: string;
  // cut: it is only the first part, and GET /api/chat/output has all of it.
  text?: string;
  cut?: true;
  prompt?: string;
  report?: string;
  events?: ChatEvent[];
  // How many events are before these.
  earlier?: number;
};

export type LiveNow = { text: string; at: number; done?: string; next?: string[] };

export type LiveChat = {
  id: string;
  sessionId: string | null;
  // The chat's first session when it has moved on (/clear, build tasks), so lists can place it before the new one is saved.
  firstSession?: string;
  // The session of the chat that started this build chat, so lists can fold it before its own session is saved.
  spawnedBy?: string;
  // The session of the chat this side chat was copied from with /subtask.
  sideOf?: string;
  // It is archived and open to read, so the lists of chats leave it out.
  archived?: true;
  cwd: string;
  // The worktree the agent last edited in when it is not the chat's folder; file and git routes use it.
  workDir?: string;
  title: string;
  running: boolean;
  agents?: number;
  agentList?: LiveAgent[];
  // Commands left running in the background that the chat waits for.
  commands?: number;
  now?: LiveNow;
  // How many requests are open, without those you put off. A plan that is ready counts as one, and has no `request`.
  pending: number;
  // You put a request off until then, the first time when there are several.
  later?: number;
  // How many of those come from a build that runs for the night. They ring at its stop time, not now.
  quiet?: number;
  // A build for the night runs, or ran, in the chat itself, so none of its turns rings before the stop time.
  quietTurns?: true;
  // What the first one asks: "Question", "Plan approval", "Permission: Bash" or "Build plan".
  ask?: string;
  // That first request, so the session list can answer it without opening the chat.
  request?: PendingRequest;
  status: string;
  lastActive: number;
  mcpFailed?: number;
  stalled?: boolean;
  failed?: boolean;
  // Its last turn ended after you last had the chat on screen, or you marked it as unread.
  unseen?: boolean;
  model?: string;
  provider?: Provider;
  last?: string;
  edits?: { add: number; del: number };
  cost?: number;
  spend?: { today: Record<string, number>; week: Record<string, number> };
  pr?: number;
  // The repository of the chat's PR: the server's repoKey of its folder, shared by the repo's linked worktrees.
  prRepo?: string;
  prChecks?: CheckState;
  todos?: { done: number; total: number };
  run?: {
    id: string;
    kind: ChatRun['kind'];
    state: ChatRun['state'];
    why?: string;
    nextAt: number | null;
    round: number;
    needsYou: boolean;
    // It runs on the engine, so GET /api/build/run has it.
    engine?: true;
    // A build's tasks, "7 of 18".
    progress?: string;
    outcome?: RoundOutcome;
    line?: string;
  };
};

export type AttentionKind = 'ci' | 'changes' | 'review' | 'ready' | 'issue' | 'stale' | 'commit' | 'deploy';

export type AttentionItem = {
  id: string;
  kind: AttentionKind;
  repo: string;
  cwd: string;
  number: number;
  title: string;
  url: string;
  since: number;
  prompt: string;
  chatId?: string;
  sha?: string;
  fixing?: string;
};

export const ATTENTION_LABEL: Record<AttentionKind, string> = {
  ci: 'CI failing',
  changes: 'Changes requested',
  review: 'Review requested',
  ready: 'Ready to merge',
  issue: 'Assigned to you',
  stale: 'No review for days',
  commit: 'Uncommitted changes',
  deploy: 'Deploy failed',
};

export type SavedSession = {
  sessionId: string;
  title: string;
  cwd: string;
  gitBranch: string | null;
  lastModified: number;
  createdAt?: number;
  firstPrompt?: string;
  summary?: string;
  provider?: Provider;
  parentId?: string;
  via?: SubVia;
  startedAt?: number;
  spawnedBy?: string;
  sideOf?: string;
  // The chat's folder no longer exists; it opens read-only.
  missing?: boolean;
  // As on LiveChat, on the chat's row only; an open chat's own fields win.
  unseen?: boolean;
  failed?: boolean;
};

// How a sub-chat started: a /clear typed in the chat, or one sent by the chat's build run.
export type SubVia = 'clear' | 'build';

// A chat started by another chat (a build from the start_build tool, a side chat from /subtask), keyed by the child's
// session id.
export type SpawnLink = { parent: string; kind: 'build' | 'side'; at: number };

export type BuildCardState = 'spec' | 'approval' | 'running' | 'paused' | 'needs' | 'done' | 'stopped';

// One build a chat started, as GET /api/chat/spawned returns it for the transcript's build card.
export type SpawnedBuild = {
  chatId?: string;
  // The build's run, for Build all and Resume on the card.
  runId?: string;
  sessionId: string;
  title: string;
  state: BuildCardState;
  done: number;
  total: number;
  round?: string;
  // What a build that needs you waits for.
  why?: string;
  // Why Build all has to wait.
  waits?: string;
  // The full path of the build's spec, for Open spec.
  spec?: string;
  provider?: Provider;
  // The short model while the build's chat is open.
  model?: string;
  lastActive?: number;
  // Chats the user typed in after the build, each titled from its first message.
  continuations?: Continuation[];
};

export type Continuation = { sessionId: string; title: string; lastActive: number };

export const COMPACT_AT = 200_000;

export const compactAt = (contextWindow?: number | null) =>
  contextWindow ? Math.round(contextWindow * 0.8) : COMPACT_AT;

export const BIN_MS = 7 * 24 * 60 * 60 * 1000;

// An unpinned chat idle this long moves to the bin on its own; each repo keeps its latest row.
export const ARCHIVE_MS = 7 * 24 * 60 * 60 * 1000;

// An archived chat. deletedAt: when it was archived.
export type BinnedSession = {
  sessionId: string;
  title: string;
  cwd: string;
  lastModified: number;
  deletedAt: number;
  // When it is deleted for good. Not there for one that stays until you delete it.
  until?: number;
  // It stays past its day, because its worktree has work that is not merged.
  unmerged?: true;
  // Why it could not be deleted. The next try goes on from there.
  failed?: string;
};

export type RepoKind = 'new' | 'web' | 'service' | 'infra' | 'data' | 'app' | 'docs' | 'other';

export type Repo = {
  name: string;
  root: string;
  kind: RepoKind;
  cwd: string;
  branch: string;
  dirty: number;
  lastCommit: number;
  paseo: boolean;
};

// What a worktree still holds that is nowhere else, each left out when there is none. settings names files like .env that
// differ from the main folder's.
export type WorktreeHolds = {
  inUse?: true;
  files?: number;
  // Commits only on this Mac, and those that are on no branch at all.
  commits?: number;
  noBranch?: number;
  settings?: string[];
};

export type Worktree = {
  id: string;
  project: string;
  repo: string;
  name: string;
  cwd: string;
  dirty: number;
  lastActive: number;
  // The number of the merged pull request that has this worktree's last commit, if any.
  merged?: number;
  // Not set when git could not say, and the worktree then stays.
  holds?: WorktreeHolds;
  removable: boolean;
};

// How a new chat works. place: in the project, or in its own copy of it. start: plan writes a plan first, build makes
// the text a build. mode, review, style, model and effort are as in SessionInfo.
export type StartHow = {
  place?: 'project' | 'copy';
  start?: 'now' | 'plan' | 'build';
  mode?: string;
  review?: boolean;
  style?: string;
  model?: string;
  effort?: string;
};

// GET /api/new-chat?cwd=: what the page of a new chat in that folder is filled in with. copies: the folder can have its
// own copy per chat. branch: the one the folder is on, left out outside git. models and
// capabilities come from a chat of that provider and are left out while none is open.
export type NewChatInfo = {
  provider: Provider;
  copies: boolean;
  branch?: string;
  how: StartHow;
  models?: SessionInfo['models'];
  capabilities?: SessionInfo['capabilities'];
};

// GET /api/folders?path=: the names of the folders in one. Without a path it is the home folder, which has no parent.
export type FolderList = { path: string; parent?: string; folders: string[] };

export type ClientMessage =
  | { type: 'prompt'; text: string; id?: string; voice?: boolean }
  | { type: 'queue'; text: string; id?: string; voice?: boolean }
  | { type: 'send_now'; id: string }
  | { type: 'unqueue'; id: string }
  // Several at once, and the Undo of a removal: each comes back where it was.
  | { type: 'unqueue_all'; ids: string[] }
  | { type: 'requeue'; ids: string[] }
  // A new text for a waiting message, which keeps its place. One the agent read meanwhile gets `alreadyRead`.
  | { type: 'change_queued'; id: string; text: string }
  | { type: 'steer'; text: string; id?: string }
  // Answers by question text: the picked labels, or what the user typed instead.
  | { type: 'answer'; id: string; answers: Record<string, string> }
  // note: why it is denied, or what to do instead. read: it was read to its end in its chat, without which one with
  // confirmFirst or cantUndo is not allowed. changes: whether it changes files without asking after a plan; without it
  // the agent goes on as it did before the plan.
  | {
      type: 'permission';
      id: string;
      allow: boolean;
      always?: boolean;
      note?: string;
      read?: boolean;
      changes?: boolean;
    }
  // Puts a request off until then.
  | { type: 'later'; id: string; until: number }
  | { type: 'allow_blocked'; id: string }
  | { type: 'set_model'; model: string }
  | { type: 'set_effort'; effort: string }
  | { type: 'set_output_style'; style: string }
  | { type: 'set_account'; account: string }
  | { type: 'set_permission_mode'; mode: string }
  | { type: 'set_review'; on: boolean }
  | { type: 'set_dirs'; dirs: string[] }
  | { type: 'review'; id: string; action: ReviewAction; file?: string; hunk?: number }
  // Brings the undone changes of a review back. over: the files changed since that may be written over.
  | { type: 'bring_back'; id: string; over?: string[] }
  | { type: 'run'; run: string; op: RunOp }
  // Your unsent comments on the spec of a build, in place of those kept before. send: they go to its chat as one message.
  | { type: 'comments'; run: string; comments?: SpecComment[]; send?: boolean }
  | { type: 'interrupt' }
  // Takes the chat and its files back to before the prompt `id`, and undo_rewind undoes that.
  | { type: 'rewind'; id: string }
  | { type: 'undo_rewind' }
  | { type: 'stop_task'; toolUseId: string }
  | { type: 'clear_shells' }
  | { type: 'view'; id: string }
  | { type: 'retry' }
  | { type: 'close'; id: string }
  | { type: 'open_session'; sessionId: string }
  | {
      type: 'new_session';
      cwd?: string;
      fork?: string;
      upTo?: string;
      profile?: 'work' | 'personal';
      model?: string;
      provider?: Provider;
      text?: string;
      // Of the text's message. Sent again with the same id, it opens the chat the first one started.
      id?: string;
      // What was chosen for it. What is left out is as in the last chat in that folder.
      how?: StartHow;
    }
  | { type: 'mcp_status' }
  | { type: 'phone_alarm_result'; id: string; ok: boolean; notified?: boolean; weekday?: string; error?: string }
  // page: its name, such as "Finance, Portfolio". picture: a PNG or JPEG under 2 MB in base64. note: what the picture
  // lacks, or why there is none. error: why the page can't be read.
  | {
      type: 'look_at_page_result';
      id: string;
      page?: string;
      text?: string;
      picture?: string;
      note?: string;
      error?: string;
    }
  | { type: 'usage' }
  | { type: 'context_usage' }
  | { type: 'mcp_reconnect'; name: string }
  | { type: 'mcp_toggle'; name: string; enabled: boolean }
  | { type: 'restart'; now?: boolean };

// conflict: an unmerged path after a stopped merge, rebase or cherry-pick.
export type GitFile = { path: string; status: 'M' | 'A' | 'D' | 'R' | '?'; staged: boolean; conflict?: true };

// hashes: one blob id per row, keyed s:path (staged) or w:path (worktree); a deleted worktree file has none.
export type GitStatus = {
  branch: string;
  // The HEAD commit hash, so a commit made outside the app still changes the status.
  head?: string;
  ahead: number;
  behind: number;
  files: GitFile[];
  hashes?: Record<string, string>;
  // git's prepared message after a squash merge, for the commit box.
  prepared?: string;
  // Files outside the chat's folder that a commit takes or a merge waits for, named from the folder (`../a.ts`).
  outside?: { staged: string[]; conflicts: string[] };
};

export type GitCommit = { hash: string; subject: string; at: number };

// The Source Control commit graph: one page of commits over all branches, remotes and tags, newest first in topo order.
// A stash row carries one `stash` ref (`stash@{n}`) and only its first parent.
// message: an annotated tag's subject.
export type GraphRef = { name: string; kind: 'head' | 'branch' | 'remote' | 'tag' | 'stash'; message?: string };
export type GraphCommit = {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  at: number;
  subject: string;
  refs: GraphRef[];
};
// lastFetch: mtime of FETCH_HEAD in ms, absent when the repo was never fetched.
export type GraphPage = {
  commits: GraphCommit[];
  head: string;
  upstream?: string;
  ahead: number;
  behind: number;
  lastFetch?: number;
  // The fetch URL of `origin`, for links to the commit on GitHub.
  origin?: string;
  // Commits on HEAD that no remote branch has (newest 500): the ones Squash and Reword may rewrite.
  local?: string[];
  // A cherry-pick, revert, merge or rebase (from a pull) stopped on conflicts.
  operation?: GitOperation;
  // Branch names for the conflict sides: a rebase's onto (upstream) and branch (your commits), a merge's branch (the
  // one merged in). Absent when git does not name them.
  onto?: string;
  branch?: string;
  // The commit a stopped cherry-pick or revert applies.
  pick?: { sha: string; subject: string };
  // The commit a rebase stopped at for Edit Commit: amend it, then continue.
  editing?: { sha: string; subject: string };
  more: boolean;
};
export type GitOperation = 'cherry-pick' | 'revert' | 'merge' | 'rebase';
export type GraphSearch = { commits: GraphCommit[]; more: boolean };
export type GraphStats = Record<string, { add: number; del: number; files: number }>;
export type GitRevFile = { exists: boolean; binary: boolean; image?: boolean; content: string };
// Every file path in a commit's tree, capped; `truncated` when the cap cut it.
export type GitRevTree = { paths: string[]; truncated: boolean };
// One `git reflog` line of HEAD: its commit, selector (`HEAD@{3}`), action (`reset: moving to ...`) and commit time.
export type GitReflogEntry = { hash: string; selector: string; action: string; at: number };
export type GitReflog = { entries: GitReflogEntry[]; more: boolean };
// A copy the server kept before an undo, for 7 days, and the files in it. `/api/git/bring-back` takes its id.
export type Undone = { id: string; files: string[] };

// One git run in a repo, kept in memory by the server; output is the last 4 KB. `write` marks a command that changes the repo.
export type GitRun = {
  id: number;
  args: string[];
  at: number;
  ms?: number;
  code?: number | null;
  stdout?: string;
  stderr?: string;
  running?: true;
  write?: true;
};
// One commit in Source Control's details: its files against the first parent; a rename keeps its old path in `from`.
export type CommitFile = { path: string; from?: string; status: string; add: number; del: number };
// A `Co-authored-by:` trailer of a commit.
export type CoAuthor = { name: string; email: string };
export type GitCommitDetail = {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  coAuthors: CoAuthor[];
  at: number;
  message: string;
  files: CommitFile[];
};

// The Source Control ref lists. ahead and behind count against the branch's upstream; gone when the upstream was deleted.
export type RefBranch = {
  name: string;
  hash: string;
  current: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
  gone?: boolean;
};
// `head`: the remote's default branch (refs/remotes/<name>/HEAD), without the remote prefix.
export type RefRemote = { name: string; url: string; head?: string; branches: { name: string; hash: string }[] };
export type RefStash = { ref: string; hash: string; at: number; subject: string; files: GitFile[] };
export type RefWorktree = { path: string; branch?: string; hash: string; current: boolean };
export type RefContributor = { name: string; email: string; commits: number };
// message, tagger and at (ms) only on annotated tags.
export type RefTag = { name: string; hash: string; message?: string; tagger?: string; at?: number; unpushed?: true };
export type GitRefs = {
  branches: RefBranch[];
  remotes: RefRemote[];
  tags: RefTag[];
  stashes: RefStash[];
  worktrees: RefWorktree[];
  contributors: RefContributor[];
};
// An open pull request of a branch (`branch` is its head on GitHub), from the cached PR list.
export type BranchPr = { branch: string; number: number; url: string; state: 'open' | 'draft' };

// Blame of the working file: line runs (1-based start) by commit; uncommitted lines carry the all-zero hash and no subject.
// `path` is the file's name in that commit; `base` is the commit's parent that had the file, named `from` there.
export type BlameCommit = {
  author: string;
  email: string;
  coAuthors?: CoAuthor[];
  at: number;
  subject: string;
  message: string;
  path: string;
  base?: string;
  from?: string;
};
export type GitBlame = {
  // `orig`: the first line's number in that commit.
  hunks: { hash: string; start: number; count: number; orig: number }[];
  commits: Record<string, BlameCommit>;
  // The fetch URL of `origin`, for links to the line on GitHub.
  origin?: string;
  // The repo's user.email, so the editor can say "you".
  me?: string;
};

export type CheckState = 'success' | 'failure' | 'pending' | 'none';

export type PullRequest = {
  number: number;
  title: string;
  author: string;
  branch: string;
  draft: boolean;
  review: string;
  checks: CheckState;
  updatedAt: string;
  url: string;
  sha: string;
  additions: number;
  deletions: number;
  mine: boolean;
  reviewRequested: boolean;
  // The repository the PR list was read in (repoKey), to match it with a chat's prRepo.
  repo?: string;
};

export type PullRequestDetail = {
  // The newest commit in it. Approve and Merge send it back, and are refused once there is a newer one.
  sha: string;
  body: string;
  checks: Array<{ name: string; state: CheckState; url: string }>;
  reviews: Array<{ author: string; state: string; body: string; at: string }>;
  files: Array<{ path: string; additions: number; deletions: number }>;
  commits: Array<{ oid: string; message: string; author: string }>;
  diff: string;
};

export type DeployRecord = {
  id: number;
  sha: string;
  ref: string;
  state: string;
  description: string;
  at: string;
  by: string;
  url: string;
};

export type DeployEnv = {
  name: string;
  label: string;
  // Customers use it, so only main goes there.
  production: boolean;
  defaultBranchOnly: boolean;
  deployed: DeployRecord | null;
  latest: DeployRecord | null;
  // The version to put back: never one that was taken back. `skipped` is when those left out for that went out.
  rollbackTo: DeployRecord | null;
  skipped: string[];
  history: DeployRecord[];
  // How many changes main has that are not out here, and the newest 50 of them. Null when GitHub cannot say.
  behind: number | null;
  changes: DeployChange[];
};

export type DeployChange = { title: string; by: string; at: string };

// What a deploy would send, and what to ask before it. The run sends `ref` and `sha` back, and is refused once `ref`
// names another commit.
export type DeployVersion = { ref: string; sha: string; question: string; detail: string };

export type DeployStatus = {
  apps: string[];
  app: string;
  repo: string;
  serviceUrl: string;
  // The newest commit of main on GitHub.
  head: { sha: string; branch: string };
  envs: DeployEnv[];
};

export type DeployJob = { id: string; lines: string[]; done: boolean; ok: boolean; url: string };

// Wire types the server sends and the clients read, one copy each.
export type AppState = 'ready' | 'building' | 'current' | 'none';
export type Mac = { name: string; url: string; running: number; self: boolean };
// GET /api/connect/who?address=: a Mac in your NetBird that runs Mekk, a machine that is not in it, or no answer.
export type AddressOwner = { who: 'mac'; name: string; url: string } | { who: 'stranger' | 'nobody' };
// GET /api/search: lines matching the query, ranges the [from, to] of the matches in text; more when the cap cut it.
export type SearchHit = { path: string; line: number; text: string; ranges?: [number, number][] };
export type SearchOptions = {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  include?: string;
  exclude?: string;
};
export type SearchReply = { hits: SearchHit[]; more: boolean; error?: string };
// GET /api/search/places: every file with a match, for a replace; lines hold a match each, places counts the matches.
// mtime is the file's as it was searched, 0 when it changed during the search.
export type FilePlaces = { path: string; mtime: number; lines: number[]; places: number };
export type PlacesReply = { files: FilePlaces[]; error?: string };
// POST /api/format: the formatted text, or the formatter error; none when no formatter fits the file.
// With formatter, that formatter (an id from the list) when it fits; {path, list: true} answers {formatters}.
export type FormatReply = { text: string } | { error: string; none?: true };
export type FormatterInfo = { id: string; label: string; detail: string };
// POST /api/ts: TypeScript answers at a 0-based offset of the editor text (inlayHints and semanticTokens: the range pos
// to end); lines and cols are 1-based.
export type TsOp =
  | 'quickinfo'
  | 'definition'
  | 'typeDefinition'
  | 'implementation'
  | 'highlights'
  | 'linkedEditing'
  | 'references'
  | 'diagnostics'
  | 'projectDiagnostics'
  | 'completions'
  | 'completionDetails'
  | 'rename'
  | 'codeFixes'
  | 'organizeImports'
  | 'fixAll'
  | 'signatureHelp'
  | 'navtree'
  | 'navto'
  | 'fileRename'
  | 'inlayHints'
  | 'semanticTokens'
  | 'callHierarchy'
  | 'callsIncoming'
  | 'callsOutgoing'
  | 'refactors'
  | 'refactorEdits'
  | 'preparePasteEdits'
  | 'pasteEdits'
  | 'sourceDefinition'
  | 'fileReferences'
  | 'restart';
// A completion entry; `entry` sends name, source and data back for its details.
export type TsCompletion = {
  name: string;
  kind: string;
  sort: string;
  insert?: string;
  source?: string;
  module?: string;
  data?: unknown;
  action?: true;
  snippet?: true;
};
export type TsCompletionEntry = Pick<TsCompletion, 'name' | 'source' | 'data'>;
// An edit at 0-based offsets of the sent text, from an auto-import.
export type TsEdit = { from: number; to: number; insert: string };
export type TsSpan = { path: string; line: number; col: number; endLine: number; endCol: number; text?: string };
export type TsDiagnostic = Omit<TsSpan, 'path' | 'text'> & {
  message: string;
  code: number;
  // A Python language server's rule name (reportAttributeAccessIssue); TypeScript diagnostics have only code.
  rule?: string;
  severity: 'error' | 'warning' | 'info';
};
// projectDiagnostics: a diagnostic of any file of the asking file's tsserver project, or its pyright project folder.
export type TsProblem = TsDiagnostic & { path: string };
// Edits in one file (a rename, a fix): 1-based spans in tsserver's text of it, each replaced by insert.
export type TsFileEdits = { path: string; edits: (Omit<TsSpan, 'path' | 'text'> & { insert: string })[] };
// fixId names the fix's kind, so fixAll can apply it everywhere in the file.
export type TsFix = { description: string; files: TsFileEdits[]; fixId?: string };
// A refactor tsserver offers for the selection (refactors); refactorEdits sends refactor and action back.
export type TsRefactor = { refactor: string; action: string; description: string };
export type TsRefactorPick = Pick<TsRefactor, 'refactor' | 'action'>;
// A refactor's edits, the files it creates, and where to open the rename input once they are applied.
export type TsRefactorEdits = { files: TsFileEdits[]; created: string[]; renameAt?: TsCallLoc };
// pasteEdits: text pasted over pos to end, copied from span of another file (preparePasteEdits said yes for it).
export type TsPaste = { text: string; from?: TsSpan };
// The call's signature with the active parameter at [from, to) of text, its docs, and the signature's docs.
export type TsSignature = { text: string; from: number; to: number; param: string; docs: string };
// A symbol of the file (navtree, depth from 0, with the end of its whole span and tsserver's kindModifiers like "export,abstract") or of the project (navto, with its file and container).
export type TsSymbol = {
  name: string;
  kind: string;
  line: number;
  col: number;
  depth: number;
  endLine?: number;
  endCol?: number;
  path?: string;
  container?: string;
  modifiers?: string;
};
// An inlay hint at a 0-based offset of the sent text, padded by a space on the sides tsserver asks for.
export type TsInlayHint = {
  pos: number;
  text: string;
  kind: 'type' | 'parameter' | 'enum';
  before?: true;
  after?: true;
};
// Semantic tokens as quadruples in data: 0-based offset, length, index in types, bitset of modifiers.
export type TsSemanticTokens = { types: string[]; modifiers: string[]; data: number[] };
// A function in the call hierarchy: its name at path:line:col, its calls at the parent (callers calling it, or calls it
// makes) and the first call site; callHierarchy's roots have count 0 and their own name as site.
export type TsCallLoc = { path: string; line: number; col: number };
export type TsCall = TsCallLoc & { name: string; kind: string; container?: string; count: number; site: TsCallLoc };
export type TsReply =
  | { info: { kind: string; text: string; docs: string } | null }
  | { spans: TsSpan[] }
  | { diagnostics: TsDiagnostic[] }
  | { problems: TsProblem[]; more?: number }
  | { completions: TsCompletion[] }
  | { details: { text: string; docs: string; edits: TsEdit[] } | null }
  | { rename: TsFileEdits[] }
  | { fixes: TsFix[] }
  | { edits: TsFileEdits[] }
  | { signature: TsSignature | null }
  | { symbols: TsSymbol[] }
  | { highlights: { from: number; to: number; write: boolean }[] }
  | { ranges: { from: number; to: number }[] }
  | { hints: TsInlayHint[] }
  | { semantic: TsSemanticTokens }
  | { calls: TsCall[] }
  | { refactors: TsRefactor[] }
  | { refactorEdits: TsRefactorEdits }
  | { prepared: boolean }
  | { pasteEdits: TsEdit[] }
  | { restarted: boolean }
  | { error: string };
export type MemoryFile = {
  path: string;
  name: string;
  description: string;
  text: string;
  editable: boolean;
  at: number;
  // The folder's own CLAUDE.md or AGENTS.md, read by folder: it can be edited, not forgotten.
  rules?: true;
};
// A folder chats ran in that has rule or memory files of its own.
export type MemoryFolder = { path: string; files: Pick<MemoryFile, 'path' | 'name' | 'description'>[] };

// File encodings the editor reads and writes, with VS Code's status bar names.
export const ENCODINGS = {
  utf8: 'UTF-8',
  utf8bom: 'UTF-8 with BOM',
  utf16le: 'UTF-16 LE',
  utf16be: 'UTF-16 BE',
  windows1252: 'Windows 1252',
  iso88591: 'ISO 8859-1',
} as const;
export type Encoding = keyof typeof ENCODINGS;
export const isEncoding = (s: unknown): s is Encoding => typeof s === 'string' && s in ENCODINGS;
