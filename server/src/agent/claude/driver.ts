import {
  query,
  type Query,
  type SDKMessage,
  type PermissionMode,
  type PermissionResult,
} from '@anthropic-ai/claude-agent-sdk';
import {
  ACCOUNT_LABEL,
  type Account,
  type Capabilities,
  type Effort,
  type Provider,
  type ToldAt,
} from '../../../../shared/protocol.js';
import { passingFailure } from '../passing.js';
import type { AgentDriver, AgentHost, BackPoint, DriverFactory, History } from '../types.js';
import { Handed, type Lifecycle } from './stream/handed.js';
import { InputQueue } from './stream/inputQueue.js';
import { LongCommand } from './stream/longCommand.js';
import { TranscriptWatch } from './sessions/transcriptWatch.js';
import type { SystemMessage } from './stream/sdkTypes.js';
import { TaskTracker } from './stream/taskTracker.js';
import { Messages } from './stream/messages.js';
import { SystemMessages } from './stream/systemMessages.js';
import { claudeInstructionFiles } from './memory.js';
import { agentOptions, userMessage } from './options.js';
import { Told } from '../told.js';
import { mcpFrom } from './mcp/mcp.js';
import { loadOpenRouter, openRouterModels, openRouterValue } from './openrouter.js';
import { McpControl } from './mcp/mcpControl.js';
import { loadContextUsage, loadMeta, loadUsage } from './stream/queryInfo.js';
import {
  configDir,
  limitEventText,
  limitEventUntil,
  assertSubscriptionEnv,
  assertSubscriptionAccount,
  loggedInAccounts,
  markLimited,
  otherAccount,
  reopenAccount,
} from './accounts.js';
import { noteSignIn } from './signIn.js';
import { claudeRules } from './unattended.js';
import { loadSettings, unattendedLimits } from '../../settings.js';
import { ToolHooks } from './mcp/toolHooks.js';
import { continuedTurn } from './stream/subagents.js';
import { StreamText } from './stream/stream.js';
import { historyFrom } from './sessions/transcript.js';
import { OPENROUTER_PREFIX } from '../../../../shared/workspace/openrouter.js';
import { DEFAULT_OUTPUT_STYLE } from '../../../../shared/chat/chatMenu.js';
import { claudeTokens, recordCall } from '../../usage/calls.js';
import { forkAt } from './sessions/forkAt.js';
import { pointBefore } from './sessions/pointBefore.js';
import { addedDirs, saveAddedDirs } from './addedDirs.js';

const USAGE_EVERY = 10 * 60_000;

export type ClaudeOptions = {
  resume?: string;
  fork?: boolean;
  openrouter?: boolean;
  account?: Account;
  pinned?: boolean;
  unattended?: boolean;
};

export const claudeDriver =
  (cwd: string, o: ClaudeOptions = {}): DriverFactory =>
  (host) =>
    new ClaudeDriver(host, { ...o, account: o.account ?? reopenAccount(o.resume, cwd) });

// A setting the CLI refuses leaves its current one in place, so the error is dropped.
const keepCurrent = () => {
  // Nothing to undo.
};

const cliModel = (model: string) =>
  model.startsWith(OPENROUTER_PREFIX) ? model.slice(OPENROUTER_PREFIX.length) : model;

export class ClaudeDriver implements AgentDriver {
  private q: Query | null = null;
  private closed = false;
  private input = new InputQueue(() => this.closed);
  private usageTimer: ReturnType<typeof setInterval> | undefined;

  private live: StreamText;

  private resumedMode = false;
  private allowed: string[] = [];
  private mcp = new McpControl(
    () => this.cwd,
    () => this.q,
    () => this.open(),
  );

  private watcher: TranscriptWatch;
  readonly toolHooks: ToolHooks;
  private tasks: TaskTracker;
  private longCommand: LongCommand;
  private handed = new Handed();
  private messages: Messages;
  private systemMessages: SystemMessages;
  private restore: { model: string | null; permissionMode: string | null } | null = null;

  private resume?: string;
  private fork: boolean;
  // Where the next message goes on when the chat went back.
  private point: BackPoint | null = null;
  account: Account;
  private pinned: boolean;
  private readonly openrouter: boolean;
  readonly unattended: boolean;
  dirs: string[];
  private memories: Told;
  lean = false;
  // An interrupt was sent during this turn (Stop, Send now, a steer).
  private interrupting = false;
  // The error the CLI marked its last message with.
  private apiError: string | undefined;

  constructor(
    private host: AgentHost,
    o: ClaudeOptions = {},
  ) {
    this.resume = o.resume;
    this.fork = o.fork ?? false;
    this.account = o.account ?? 'main';
    this.pinned = o.pinned ?? false;
    this.openrouter = o.openrouter ?? false;
    this.unattended = o.unattended ?? false;
    this.dirs = addedDirs(o.resume);
    this.memories = new Told(
      () => this.cwd,
      o.resume,
      (told) => this.tell(told),
    );
    this.live = new StreamText(host);
    this.toolHooks = new ToolHooks(host);
    this.tasks = new TaskTracker(host);
    this.longCommand = new LongCommand(
      this.tasks,
      () => this.handed.waiting,
      async (toolUseId) => this.q?.backgroundTasks(toolUseId),
    );
    this.messages = new Messages(host, this.tasks, () => this.claudeAccount);
    this.systemMessages = new SystemMessages(host, this.tasks, (msg) => this.onInit(msg));
    this.watcher = new TranscriptWatch({
      host,
      isClosed: () => this.closed,
      attached: () => this.attached,
      taskCount: () => this.tasks.count,
      restart: () => this.restart(),
      history: (...args) => this.history(...args),
    });
  }

  private tell(told: ToldAt[]) {
    this.host.setSession({ told });
    this.memories.save(this.state.session.sessionId);
  }

  get told() {
    return this.memories.log;
  }

  // On OpenRouter the models, effort and the Opus advisor are not Anthropic's, so they are left out.
  get capabilities(): Capabilities {
    return {
      rewind: true,
      mcp: true,
      mcpEdit: true,
      connectors: !this.openrouter,
      effort: !this.openrouter,
      stopTask: true,
      subagents: true,
      forkAt: true,
      contextUsage: true,
      addDir: true,
    };
  }

  get instructionFiles() {
    return claudeInstructionFiles(this.cwd);
  }

  readonly compactEndsTurn = false;

  get provider(): Provider {
    return this.openrouter ? 'openrouter' : 'claude';
  }

  private get claudeAccount() {
    return this.openrouter ? null : this.account;
  }

  accounts(): Account[] {
    return this.openrouter ? [] : loggedInAccounts();
  }

  setAccount(a: Account) {
    if (a === this.account) return;
    this.account = a;
    this.host.setSession({ usage: null });
    if (!this.q) return;
    // Started again at once so the new account's usage shows before the next prompt.
    this.restart();
    this.start();
    this.host.restarted('Claude restarted on another account');
  }

  limitHit(until: number) {
    if (this.openrouter) return null;
    markLimited(this.account, until);
    if (this.pinned) return null;
    const next = otherAccount(this.account);
    if (next) this.setAccount(next);
    return next;
  }

  // Ends the CLI process; the next prompt resumes the session in a fresh one with the same settings.
  private restart() {
    const q = this.q;
    if (!q) return;
    this.detach();
    this.live.end();
    q.close();
  }

  runningTasks() {
    return this.tasks.list();
  }

  private detach() {
    const { model, permissionMode, sessionId } = this.state.session;
    this.restore = { model, permissionMode };
    this.resume = sessionId ?? this.resume;
    this.q = null;
    this.input.release(true);
    this.tasks.clear();
    this.handed.lost();
    this.longCommand.close();
    this.messages.dropEdits();
  }

  get attached() {
    return this.q !== null;
  }

  private get state() {
    return this.host.state;
  }

  private get cwd() {
    return this.host.cwd;
  }

  watchHistory(on: boolean) {
    this.watcher.watchHistory(on);
  }

  settled() {
    void this.loadUsage();
    this.watcher.settled();
  }

  kill() {
    this.q?.close();
  }

  close() {
    this.closed = true;
    this.longCommand.close();
    clearInterval(this.usageTimer);
    this.watchHistory(false);
    this.input.release(false);
    this.q?.close();
  }

  async loadHistory() {
    if (!this.resume) return null;
    return this.watcher.loadHistory(this.resume);
  }

  private history(...args: Parameters<typeof historyFrom>): History {
    const { events, context, cache, agents } = historyFrom(...args);
    this.tasks.agents = agents;
    return { events, context, cache };
  }

  // The OpenRouter settings, or null for a chat on the subscription.
  private payer() {
    if (!this.openrouter) {
      assertSubscriptionEnv();
      assertSubscriptionAccount(this.account);
      return null;
    }
    const openrouter = loadOpenRouter();
    if (!openrouter) throw new Error('The OpenRouter key was removed in Settings');
    return openrouter;
  }

  start() {
    if (this.q || this.closed) return;
    const openrouter = this.payer();
    const unattended = this.unattended ? claudeRules(this.cwd, unattendedLimits(loadSettings().unattended)) : undefined;
    const options = agentOptions({
      cwd: this.cwd,
      dirs: this.workDirs,
      treeRules: this.host.tree?.rules(),
      resume: this.point && !this.point.after ? undefined : this.resume,
      resumeAt: this.point?.after ?? undefined,
      host: this.host,
      chat: () => this.state.session.sessionId,
      canUseTool: (toolName, input, opts) => this.host.canUseTool(toolName, input, opts) as Promise<PermissionResult>,
      beforeAgent: (input, _id, { signal }) => this.toolHooks.beforeAgent(input, signal),
      beforeEdit: (input) => this.toolHooks.beforeEdit(input, unattended),
      beforeStatus: async (input) => this.toolHooks.beforeStatus(input),
      beforeBash: (input) => this.toolHooks.beforeBash(input),
      beforeSearch: async (input) => this.toolHooks.beforeSearch(input),
      onSubagentStart: async (input) => this.toolHooks.onSubagentStart(input),
      beforeTool: async (input) => (unattended ? this.toolHooks.beforeTool(input, unattended) : {}),
      afterTool: async (input) => this.toolHooks.afterTool(input),
      onPrompt: async (input) => this.toolHooks.onPrompt(input, this.memories),
      onStop: (input) => this.toolHooks.onStop(input),
      mcp: this.mcp.added,
      effort: (!openrouter && this.state.session.effort) || undefined,
      mode: (this.state.session.permissionMode as PermissionMode | null) ?? undefined,
      fork: this.fork,
      configDir: configDir(this.account),
      openrouter,
      unattended,
      preferences: this.lean && !openrouter ? this.memories.none() : this.memories.start(),
      lean: this.lean,
      task: this.host.task?.kind,
    });
    this.mcp.servers = options.mcpServers ?? {};
    this.q = query({ prompt: this.input.stream(), options });
    this.applySettings(this.q);
    void this.consume();
    void this.loadMeta();
    void this.loadUsage();
    // Plan usage also moves from other chats and other devices, so an idle chat reads it again every few minutes.
    clearInterval(this.usageTimer);
    this.usageTimer = setInterval(() => void this.loadUsage(), USAGE_EVERY);
    this.usageTimer.unref?.();
  }

  private applySettings(q: Query) {
    if (this.restore) {
      const { model, permissionMode } = this.restore;
      this.restore = null;
      if (model) void q.setModel(cliModel(model)).catch(keepCurrent);
      if (permissionMode) void q.setPermissionMode(permissionMode as PermissionMode).catch(keepCurrent);
    }
    void q
      .applyFlagSettings({ outputStyle: this.state.session.outputStyle ?? DEFAULT_OUTPUT_STYLE })
      .catch(keepCurrent);
    if (this.allowed.length) void q.applyFlagSettings({ permissions: { allow: this.allowed } }).catch(keepCurrent);
  }

  private async loadMeta() {
    if (this.q) return loadMeta(this.q, this.host, this.openrouter ? openRouterModels(loadOpenRouter()) : []);
  }

  refreshUsage() {
    return this.loadUsage();
  }

  async loadContextUsage() {
    if (this.q) return loadContextUsage(this.q, this.host);
  }

  private async loadUsage() {
    const q = this.q;
    if (q && !this.openrouter) return loadUsage(q, this.host, () => q === this.q, this.account);
  }

  async mcpStatus() {
    return this.mcp.status();
  }

  async reconnectMcp(name: string) {
    return this.mcp.reconnect(name);
  }

  async toggleMcp(name: string, enabled: boolean) {
    return this.mcp.toggle(name, enabled);
  }

  private open() {
    this.start();
    if (!this.q) throw new Error('This chat was closed');
    return this.q;
  }

  async addMcp(name: string, def: unknown) {
    return this.mcp.add(name, def);
  }

  async loginMcp(name: string) {
    return this.mcp.login(name);
  }

  async setModel(model: string) {
    const openrouter = model.startsWith(OPENROUTER_PREFIX);
    if (openrouter !== this.openrouter) throw new Error('Start a new chat to change provider');
    this.start();
    await this.q?.setModel(cliModel(model));
    return { model };
  }

  // A build chat runs its tasks with the lean tool set; the CLI takes it at launch, so an open one restarts.
  setLean(on: boolean) {
    if (on === this.lean) return;
    this.lean = on;
    if (this.q) this.restart();
  }

  // The CLI takes its folders at launch, so an open one restarts and the next prompt resumes with them.
  setDirs(dirs: string[]) {
    this.dirs = dirs;
    const id = this.state.session.sessionId ?? this.resume;
    if (id) void saveAddedDirs(id, dirs);
    if (!this.q) return;
    this.restart();
    this.host.restarted('Claude restarted to change its folders');
  }

  async addDir(dir: string) {
    this.start();
    const dirs = [...new Set([...this.dirs, dir])];
    await this.q?.applyFlagSettings({
      permissions: { allow: this.allowed, additionalDirectories: [...this.workDirs, dir] },
    });
    this.dirs = dirs;
    const id = this.state.session.sessionId ?? this.resume;
    if (id) await saveAddedDirs(id, dirs);
  }

  private get workDirs() {
    const dir = this.host.tree?.dir;
    return dir ? [...this.dirs, dir] : this.dirs;
  }

  // The chat's worktree was just made, so the running CLI may write there without asking.
  treeMade() {
    void this.q
      ?.applyFlagSettings({ permissions: { allow: this.allowed, additionalDirectories: this.workDirs } })
      .catch(keepCurrent);
  }

  async setOutputStyle(style: string) {
    this.start();
    await this.q?.applyFlagSettings({ outputStyle: style });
  }

  async setEffort(level: Effort) {
    this.start();
    await this.q?.applyFlagSettings({ effortLevel: level });
  }

  async setPermissionMode(mode: string) {
    this.start();
    await this.q?.setPermissionMode(mode as PermissionMode);
  }

  async allow(rule: string) {
    const known = this.allowed.includes(rule);
    this.start();
    if (known) return false;
    this.allowed = [...this.allowed, rule];
    await this.q?.applyFlagSettings({ permissions: { allow: this.allowed, additionalDirectories: this.workDirs } });
    return true;
  }

  send(text: string, id?: string, priority?: 'next') {
    // The CLI takes back and reports only messages that carry a uuid.
    const uuid = id && this.handed.track(id, priority === 'next');
    this.input.push({ ...userMessage(text), ...(uuid && { uuid }), ...(priority && { priority }) });
  }

  read(id: string) {
    return this.handed.read(id);
  }

  takeBack(id: string) {
    const q = this.q as unknown as { cancelAsyncMessage(uuid: string): Promise<boolean> } | null;
    return this.handed.takeBack(id, async (uuid) => Boolean(await q?.cancelAsyncMessage(uuid)));
  }

  dropInput() {
    return this.input.drop();
  }

  compact(instructions = '') {
    this.send(`/compact ${instructions}`.trim());
  }

  command() {
    return false;
  }

  review(target: 'local' | number, id?: string) {
    this.send(target === 'local' ? '/code-review' : `/code-review ${target}`, id);
  }

  forkAt(sessionId: string, reply: Parameters<typeof forkAt>[2], title: string) {
    return forkAt(sessionId, this.cwd, reply, title);
  }

  async rewind(id: string, dryRun = false) {
    const q = this.open();
    return dryRun ? q.rewindFiles(this.handed.uuidOf(id), { dryRun }) : q.rewindFiles(this.handed.uuidOf(id));
  }

  pointBefore(id: string) {
    return pointBefore(this.cwd, this.state.session.sessionId ?? this.resume, this.handed.uuidOf(id));
  }

  // The CLI takes the point at launch, so an open one ends and the next message starts it there.
  goTo(point: BackPoint | null) {
    this.point = point;
    this.restart();
  }

  private wentOn() {
    if (!this.point) return;
    this.point = null;
    this.host.wentOn();
  }

  async interrupt(cancelQueued = false) {
    if (this.host.state.session.running) this.interrupting = true;
    await (this.q as unknown as { interrupt(o: { cancelQueued: boolean }): Promise<unknown> } | null)?.interrupt({
      cancelQueued,
    });
  }

  async stopTask(toolUseId: string) {
    const id = this.tasks.taskIdOf(toolUseId);
    if (!id || !this.q) return false;
    const live = this.tasks.isRunning(id);
    const ok = await this.q.stopTask(id).then(
      () => true,
      () => false,
    );
    return ok && live;
  }

  private async consume() {
    const q = this.q;
    if (!q) return;
    // The account this process runs on; the chat may move to another while its last messages arrive.
    const account = this.claudeAccount;
    try {
      for await (const msg of q) {
        noteSignIn(account, msg);
        // A bug in handling one message must not end the CLI and the turn with it.
        try {
          this.handle(msg);
        } catch (err) {
          process.stderr.write(`handle ${msg.type} failed: ${err instanceof Error ? err.stack : String(err)}\n`);
        }
      }
    } catch (err) {
      if (this.q === q) this.host.system(`Session error: ${String(err)}`);
    } finally {
      if (this.q === q) {
        // The CLI is gone; drop it so the next prompt resumes the session in a fresh process.
        this.detach();
        this.input.clear();
        if (!this.closed) this.live.end();
        this.host.exited();
      }
    }
  }

  private onLifecycle(msg: Lifecycle) {
    const message = this.handed.note(msg);
    if (message?.state === 'read') this.host.taken(message.id);
    if (message?.state === 'queued') this.longCommand.check();
  }

  private handle(msg: SDKMessage | Lifecycle) {
    // Turns the CLI starts by itself (a subagent handing back, a scheduled job) come without a prompt from us.
    if ((msg.type === 'assistant' || msg.type === 'stream_event') && !msg.parent_tool_use_id) {
      continuedTurn(this.host);
      this.host.turnOutput();
    }
    switch (msg.type) {
      case 'command_lifecycle':
        return this.onLifecycle(msg);
      case 'rate_limit_event':
        return this.onRateLimit(msg);
      case 'system':
        this.systemMessages.handle(msg);
        if (msg.subtype === 'task_started') this.longCommand.check();
        return;
      case 'stream_event':
        if (!msg.parent_tool_use_id) this.live.event(msg.event);
        return;
      case 'assistant':
        recordCall(this.openrouter ? 'openrouter' : this.account, msg.session_id, msg.message);
        if (msg.parent_tool_use_id) return this.messages.subagent(msg, msg.parent_tool_use_id);
        this.wentOn();
        this.apiError = msg.error;
        return this.messages.assistant(msg);
      case 'user':
        return this.messages.user(msg);
      case 'result':
        return this.onResult(msg);
      default:
        return;
    }
  }

  private onRateLimit(msg: Extract<SDKMessage, { type: 'rate_limit_event' }>) {
    const until = limitEventUntil(msg);
    if (!until) return;
    // An idle chat moves to the other account at once; the new CLI must not be interrupted.
    const q = this.q;
    const running = this.host.state.session.running;
    if (this.host.limit(until) && running) this.host.system(limitEventText(msg, ACCOUNT_LABEL[this.account]));
    if (this.q === q) this.interrupt().catch(() => undefined);
  }

  private onInit(msg: Extract<SystemMessage, { subtype: 'init' }>) {
    const host = this.host;
    const changed = msg.model !== this.state.session.model;
    if (this.fork) {
      this.fork = false;
      this.watchHistory(false);
      host.system('Forked into a new chat');
    }
    const newId = this.watcher.active && msg.session_id !== this.state.session.sessionId;
    if (this.dirs.length && msg.session_id !== this.state.session.sessionId)
      void saveAddedDirs(msg.session_id, this.dirs);
    this.memories.save(msg.session_id);
    const or = this.openrouter ? loadOpenRouter() : null;
    host.setSession({
      sessionId: msg.session_id,
      model: or ? openRouterValue(or, msg.model) : msg.model,
      permissionMode: msg.permissionMode,
      apiKeySource: msg.apiKeySource,
      mcp: mcpFrom(msg.mcp_servers, msg.tools),
    });
    if (this.point && !this.point.after) this.wentOn();
    if (newId) this.watchHistory(true);
    if (changed) host.system(`Session started with ${msg.model}`);
    // A chat goes on in the mode you chose, and in Auto when you never did.
    const mode = (host.mode?.chosen ?? 'auto') as PermissionMode;
    if (this.resume && msg.permissionMode !== mode && !this.resumedMode) {
      this.resumedMode = true;
      void this.q?.setPermissionMode(mode).then(() => host.setSession({ permissionMode: mode }), keepCurrent);
    }
    if (this.state.session.commands.length === 0) void this.loadMeta();
  }

  private onResult(msg: Extract<SDKMessage, { type: 'result' }>) {
    this.live.end();
    if ('startup_failure_reason' in msg && msg.startup_failure_reason === 'resume_target_not_found')
      this.host.task?.lost(msg.errors[0] ?? 'Claude no longer has this session');
    const ok = msg.subtype === 'success';
    const interrupted =
      msg.subtype === 'error_during_execution' &&
      (this.interrupting || this.host.state.session.stopping || interruptedResult(msg));
    this.interrupting = false;
    const passing =
      ok && msg.is_error && PASSING.has(this.apiError ?? '') ? passingFailure(msg.api_error_status) : undefined;
    this.apiError = undefined;
    this.host.turnResult({
      id: msg.uuid,
      ok,
      text: ok ? msg.result : turnEndText(msg.subtype, 'errors' in msg ? msg.errors : []),
      tokens: claudeTokens(this.state.session.model ?? '', msg.usage),
      isError: msg.is_error,
      ...(interrupted && { interrupted }),
      ...(passing && { passing }),
    });
  }
}

// The CLI also marks a lost connection server_error, after its own retries.
const PASSING = new Set(['server_error', 'overloaded', 'rate_limit']);

const TURN_END: Record<string, string> = {
  error_max_turns: 'it reached the turn limit',
  error_max_budget_usd: 'it reached the cost budget',
  error_during_execution: 'the Claude CLI failed',
  error_max_structured_output_retries: 'the answer did not fit the asked format',
};

export function turnEndText(subtype: string, errors: string[]) {
  const first = errors[0] ? `: ${errors[0]}` : '';
  return `Turn ended: ${TURN_END[subtype] ?? subtype}${first}`;
}

export function interruptedResult(msg: { terminal_reason?: string; errors?: string[] }) {
  if (msg.terminal_reason === 'aborted_tools' || msg.terminal_reason === 'aborted_streaming') return true;
  return (msg.errors ?? []).some((e) => e.includes('stop_reason=tool_use') && e.includes('result_type=user'));
}
