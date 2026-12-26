import type { McpServerDef } from '../integrations/mcpClient.js';
import type { UnattendedLimits } from '../settings.js';
import type { ChatTree } from '../workspace/chatTree.js';
import type { ComparedScreen } from '../../../shared/build/design.js';
import type { TurnTokens } from '../../../shared/usage/prices.js';
import type { RawUsage, UsageKey } from '../usage/store.js';
import type {
  Account,
  AgentEvent,
  BuildAct,
  SavedSession,
  CacheInfo,
  Capabilities,
  ChatEvent,
  ConnectorGroup,
  Effort,
  McpConfigEntry,
  McpServer,
  MemoryFile,
  Provider,
  ServerMessage,
  ServerState,
  SessionInfo,
  ToldAt,
} from '../../../shared/protocol.js';

export type PermissionDecision =
  | { behavior: 'allow'; updatedInput: Record<string, unknown>; updatedPermissions?: unknown[] }
  // note: the user's own words, which message also holds, for a provider whose refusal has no text.
  | { behavior: 'deny'; message: string; note?: string };

export type AskOptions = {
  suggestions?: unknown[];
  title?: string;
  description?: string;
  decisionReason?: string;
  defaultToNo?: boolean;
  suppressAlwaysAllowRule?: boolean;
  signal: AbortSignal;
};

export type Cron = { schedule: string; prompt: string; recurring: boolean };

export type RunningTask = {
  toolUseId: string;
  tool: string;
  description: string;
  shell?: boolean;
  startedAt?: number;
  // When a background command last wrote output.
  activeAt?: number;
};

export type History = { events: ChatEvent[]; context: number | null; cache: CacheInfo | null };

// interrupted: the turn ended because it was stopped or steered, so its error is the stop itself.
export type TurnResult = {
  at?: number;
  costUsd?: number | null;
  id: string;
  ok: boolean;
  text: string;
  tokens?: TurnTokens;
  isError: boolean;
  interrupted?: boolean;
  // Why the turn failed, when the same turn may work after a wait.
  passing?: string;
};

// What a session asks of the agent behind it.
export interface AgentDriver {
  readonly provider: Provider;
  readonly capabilities: Capabilities;
  readonly attached: boolean;
  // The files the agent reads as instructions, the first being the repo's.
  readonly instructionFiles: string[];
  readonly account: Account;
  // A scheduled job's chat: its agentview tool calls refuse run_code and job writes.
  readonly unattended: boolean;
  accounts(): Account[];
  setAccount(a: Account): void;
  limitHit(until: number): Account | null;
  start(): void;
  send(text: string, id?: string, priority?: 'next'): void;
  dropInput(): number;
  // True once Claude has read a message sent with that id.
  read?(id: string): boolean;
  // Takes back a message sent with 'next'; false when the agent already read it. Without it such a message cannot be
  // removed. A driver that has it reports each message it reads with taken().
  takeBack?(id: string): Promise<boolean>;
  // True when a message sent with 'next' joins the running turn, so a steer need not stop it.
  readonly joinsTurn?: boolean;
  compact(instructions?: string): void;
  // True when the driver's compaction ends with a turn result, which sends the held messages; otherwise the session sends them when it ends.
  readonly compactEndsTurn: boolean;
  // Starts a fresh conversation for /clear and ends with a turn result; without it /clear goes to the agent as a prompt.
  clear?(): void;
  command(name: string, args: string): boolean;
  review(target: 'local' | number, id?: string): void;
  interrupt(cancelQueued?: boolean): Promise<void>;
  setModel(model: string): Promise<{ model: string }>;
  setEffort(level: Effort): Promise<void>;
  setOutputStyle?(style: string): Promise<void>;
  // Folders the agent may use besides the chat folder; only drivers with the addDir capability have them.
  readonly dirs?: string[];
  // The memories the agent was told, and since when.
  readonly told?: ToldAt[];
  setDirs?(dirs: string[]): void;
  // Adds one folder while the agent runs, without a restart.
  addDir?(dir: string): Promise<void>;
  // The chat's worktree was made while the agent runs.
  treeMade?(): void;
  // On for a chat with an open build run: fewer tools and settings, so each task starts with a small context.
  setLean?(on: boolean): void;
  // Why a build cannot start on this chat, checked before its first step.
  buildBlocked?(): Promise<string | null>;
  setPermissionMode(mode: string): Promise<void>;
  allow(rule: string): Promise<boolean>;
  rewind(
    promptId: string,
    dryRun?: boolean,
  ): Promise<{
    canRewind: boolean;
    error?: string;
    filesChanged?: string[];
    insertions?: number;
    deletions?: number;
    note?: string;
  }>;
  // Where the saved conversation is just before a prompt.
  pointBefore(promptId: string): Promise<BackPoint>;
  // The next message goes on from this point, null for the end again. The host hears wentOn once it did.
  goTo(point: BackPoint | null): void;
  // `later` counts the replies after it that say the same.
  forkAt(sessionId: string, reply: { id: string; text: string; later: number } | null, title: string): Promise<string>;
  stopTask(toolUseId: string): Promise<boolean>;
  mcpStatus(): Promise<McpServer[] | null>;
  refreshUsage?(): Promise<void>;
  loadContextUsage?(): Promise<void>;
  // Background tasks (workflow runs, background agents and shell commands) that die with the CLI process.
  runningTasks?(): RunningTask[];
  reconnectMcp(name: string): Promise<void>;
  toggleMcp(name: string, enabled: boolean): Promise<void>;
  addMcp(name: string, def: unknown): Promise<{ error?: string }>;
  loginMcp(name: string): Promise<{ authUrl?: string; callbackPort?: number }>;
  loadHistory(): Promise<History | null>;
  watchHistory(on: boolean): void;
  settled(): void;
  kill(): void;
  close(): void;
}

// What the agent of a step after the tasks of a build hands in.
export type StepReport =
  | {
      kind: 'review';
      checked: string;
      unchecked: string[];
      // task: the one that built it.
      findings: { serious: boolean; text: string; task?: number }[];
      screens: ComparedScreen[];
    }
  | {
      kind: 'recap';
      parts: { id: string; now: string; try?: string }[];
      left: { task?: number; title: string; detail: string }[];
      unchecked: string[];
    }
  | {
      kind: 'look';
      // A bug or a small change. planned: a new feature or layout, by the slug of its plan. Neither: nothing was found.
      small?: {
        name: string;
        notice: string;
        why: string;
        what: string;
        files: string[];
        screens: string[];
        done: string;
      };
      planned?: { slug: string; why: string };
      // Where it looked.
      tried?: string;
    };

// A session that works on one task of a build, or on a step of its end. Only its tools end it; the end of a turn does not.
export type TaskLink = {
  kind: 'task' | StepReport['kind'];
  step(r: StepReport): string;
  // Writes a plan for the user to decide on later. Throws why it is refused.
  plan(input: Record<string, unknown>): string;
  // What the user said about this tool call before the build started, undefined when they have to be asked.
  settled(tool: string, input: Record<string, unknown>): boolean | undefined;
  done(r: { summary: string; works?: string; noCommit?: string }): Promise<string>;
  blocked(q: { question: string; example?: string; answers: { text: string; result: string }[] }): string;
  // Nothing runs any more. failed: why the last turn failed, passing as in TurnResult. limit: the usage limit that
  // cut it off, until then.
  turnEnded(t: { failed?: string; passing?: string; limit?: number }): void;
  exited(): void;
  // The provider cannot resume the session.
  lost(reason: string): void;
};

// The builds of a chat on the engine, for the chat's own agent. Each answers what the tool says, or throws why not.
export type ChatBuilds = {
  start(o: { spec: string; auto?: boolean; until?: string; more?: string; helpers?: number }): Promise<string>;
  state(build?: string): Promise<string>;
  act(build: string | undefined, act: BuildAct): Promise<string>;
};

// What the driver reports back to its session.
// prompt: the message's id in the saved conversation. after: what comes before it there, null when nothing does.
export type BackPoint = { prompt: string; after: string | null };

export interface AgentHost {
  readonly task?: TaskLink | null;
  readonly cwd: string;
  readonly state: ServerState;
  crons: Cron[];
  emit(m: ServerMessage): void;
  pushEvent(ev: ChatEvent, opts?: { release?: boolean }): void;
  eventById(id: string): ChatEvent | undefined;
  agentOf(toolUseId: string): AgentEvent | undefined;
  system(text: string, error?: boolean): void;
  setStatus(text: string, detail?: { done?: string; next?: string[] }): void;
  openFile(path: string, line?: number): void;
  // Opens a new chat in cwd and starts a /build line there, linked under the calling chat's session from; returns the chat id.
  startBuild?: (cwd: string, line: string, from?: string | null) => Promise<string>;
  // Approves the waiting specs and resumes the paused builds the session from started; returns what the tool says.
  approveBuild?: (from: string, chat?: string) => Promise<string>;
  // Writes the plan of a build and returns what the tool says. Throws why a plan is refused.
  readonly plans?: { write(input: Record<string, unknown>): Promise<string> };
  builds?: ChatBuilds;
  // Reads the page the user has open beside this chat and returns what the tool says.
  lookAtPage?: (picture: boolean) => Promise<string>;
  phoneAlarm(a: { time: string; day?: string; label?: string }): Promise<string>;
  setSession(patch: Partial<SessionInfo>): void;
  noteFile(rel: string, source: 'tool' | 'watcher'): void;
  captureEdit(file: string): void;
  // The permission mode you chose, null when you never did.
  readonly mode?: { readonly chosen: string | null };
  // The chat's own git worktree; none for a chat that works in its folder.
  tree?: ChatTree | null;
  canUseTool(toolName: string, input: Record<string, unknown>, opts: AskOptions): Promise<PermissionDecision>;
  ask(toolName: string, input: Record<string, unknown>, opts: AskOptions): Promise<PermissionDecision>;
  // `byTask`: a background task that ended started it, not a message.
  turnStarted(why?: string, byTask?: boolean): void;
  // The main agent wrote something in this turn.
  turnOutput(): void;
  turnEnded(): void;
  turnResult(r: TurnResult): void;
  taken(id: string): void;
  limit(until: number): boolean;
  startCompacting(): void;
  compacted(pre: number, post: number | null | undefined): void;
  compactFailed(error: string): void;
  blocked(toolUseId: string, tool: string, reason: string): void;
  uploadRefused(toolUseId: string, text: string): void;
  adopt(toolUseId: string): void;
  exited(): void;
  // The saved conversation went on from the point of goTo.
  wentOn(): void;
  restarted(why: string): void;
  replaceHistory(h: History): void;
}

export type DriverFactory = (host: AgentHost) => AgentDriver;

// What a chat feature asks a provider for; registry.ts holds one per provider.
export type MessageHit = { sessionId: string; role: 'user' | 'assistant'; text: string; at: string };

// The chats a provider has saved, read without starting the agent.
export type Transcripts = {
  path(id: string): string | null;
  list(): Promise<SavedSession[]>;
  read(id: string): Promise<ChatEvent[] | null>;
  // The whole output of a step, null when it is gone.
  output(id: string, toolUseId: string): Promise<string | null>;
  tail(id: string): Promise<string>;
  search(words: string[], max: number): Promise<MessageHit[]>;
  firstCommit(id: string): Promise<{ hash: string; subject: string } | null>;
  info(id: string): Promise<SavedSession | null>;
  rename(id: string, title: string): Promise<boolean>;
  // Deletes everything the agent keeps for the chat, and does nothing for a chat it does not have.
  remove(id: string): Promise<void>;
};

// The provider's connectors (claude.ai connectors, ChatGPT apps), grouped by account.
export type Connectors = {
  list(refresh: boolean): Promise<ConnectorGroup[]>;
  toggle(id: string, on: boolean): Promise<boolean>;
  signIn(id: string): Promise<string | null>;
};

// The MCP servers the provider's own config defines for a folder. Adding, toggling and logging in to one act on a
// running chat, so they go through its driver.
export type McpServers = {
  // Probed, and the plain definitions of those it would start.
  probe(cwd: string, refresh: boolean): Promise<McpServer[]>;
  servers(cwd: string): Promise<Record<string, McpServerDef>>;
  // Where those servers are configured, as the pages name it.
  serversFile: string;
  config(cwd: string): Promise<McpConfigEntry[]>;
  // A configured server's definition, or undefined when the config has none by that name.
  def(cwd: string, name: string): Promise<McpServerDef | undefined>;
};

// The plan usage a provider samples: one key per signed-in account.
export type UsageSource = {
  keys(): Promise<UsageKey[]>;
  sample(key: UsageKey): Promise<RawUsage | null>;
};

export type ProviderUsage = UsageSource & {
  chatKey(sessionId?: string): UsageKey | undefined;
  // Reads past usage the provider kept before this server recorded it.
  backfill?(): void;
};

// in: signed in. lost: a login chats have used is refused or gone. none: never set up.
// name starts a sentence; run is the CLI's own login, null when the provider has none. paste: the CLI reads a code from
// stdin. done runs after a good login. account: for a provider with several accounts, the name of this one's slot and who
// it is signed in as, null when that is not known.
export type ProviderLogin = {
  id: string;
  name: string;
  state: 'in' | 'lost' | 'none';
  run: { cmd: string[]; env?: Record<string, string | undefined>; paste: boolean; done: () => void } | null;
  account?: { slot: string; who: Who | null };
};

export type Who = { signedIn: boolean; email?: string; org?: string; orgId?: string };

export type ProviderStrategy = {
  driver(cwd: string, resume?: string, fork?: boolean, unattended?: boolean, account?: Account): DriverFactory;
  // Clears a limit mark the provider no longer deserves, so a chat does not start on a wrong one.
  verifyLimits(cwd: string, resume?: string, account?: Account): Promise<unknown>;
  accounts(): Account[];
  // The sign-ins the setup list shows, one per account.
  logins(): Promise<ProviderLogin[]>;
  // Notes the account a chat runs on, so it reopens there.
  rememberAccount?(sessionId: string, account: Account): void;
  usage: ProviderUsage;
  // The provider's own settings page, when it has one.
  settings?: { view(refresh?: boolean): unknown; save(body: Record<string, unknown>): Promise<unknown> };
  transcripts: Transcripts;
  connectors: Connectors | null;
  memory(cwd: string): Promise<MemoryFile[]>;
  memoryDirs(cwd: string): string[];
  // Folders with memory files, also those whose chats are gone.
  memoryFolders(): Promise<string[]>;
  resume(cwd: string, sessionId: string, account: Account): string | null;
  mcp: McpServers;
  // Providers with the same model ids share one set, so a client keeps one model list and last model per set.
  modelSet: string;
  // The driver options that hold a scheduled chat to its worktree and the settings' extra folders and domains.
  unattended: { limits(worktree: string, settings: UnattendedLimits): Record<string, unknown> };
};
