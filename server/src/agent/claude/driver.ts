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
} from '../../../../shared/protocol.js';
import type { AgentDriver, AgentHost, DriverFactory, History } from '../types.js';
import { InputQueue } from './stream/inputQueue.js';
import { TranscriptWatch } from './sessions/transcriptWatch.js';
import type { SystemMessage } from './stream/sdkTypes.js';
import { TaskTracker } from './stream/taskTracker.js';
import { Rewinds } from './sessions/rewinds.js';
import { Messages } from './stream/messages.js';
import { SystemMessages } from './stream/systemMessages.js';
import { claudeInstructionFiles } from './memory.js';
import { agentOptions, userMessage } from './options.js';
import { preferencesText } from '../tools/wiki.js';
import { mcpFrom } from './mcp/mcp.js';
import { loadOpenRouter, openRouterModels, openRouterValue } from './openrouter.js';
import { McpControl } from './mcp/mcpControl.js';
import { loadContextUsage, loadMeta, loadUsage } from './stream/queryInfo.js';
import {
  configDir,
  limitEventText,
  limitEventUntil,
  loggedInAccounts,
  markLimited,
  otherAccount,
  reopenAccount,
} from './accounts.js';
import { claudeRules } from './unattended.js';
import { loadSettings, unattendedLimits } from '../../settings.js';
import { ToolHooks } from './mcp/toolHooks.js';
import { continuedTurn } from './stream/subagents.js';
import { StreamText } from './stream/stream.js';
import { historyFrom } from './sessions/transcript.js';
import { OPENROUTER_PREFIX } from '../../../../shared/workspace/openrouter.js';
import { claudeTokens, recordCall } from '../../usage/calls.js';
import { forkAt } from './sessions/forkAt.js';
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

// Runs a chat on the Claude Agent SDK: one CLI process at a time, resumed from its transcript when it exits.
// The CLI knows an OpenRouter slot by its bare name; AgentView keeps the prefix to tell the provider.
const cliModel = (model: string) =>
  model.startsWith(OPENROUTER_PREFIX) ? model.slice(OPENROUTER_PREFIX.length) : model;

export class ClaudeDriver implements AgentDriver {
  private q: Query | null = null;
  private closed = false;
  private input = new InputQueue(() => this.closed);
  private usageTimer: ReturnType<typeof setInterval> | undefined;

  private live: StreamText;

  private resumedAuto = false;
  private allowed: string[] = [];
  private mcp = new McpControl(
    () => this.cwd,
    () => this.q,
    () => this.open(),
  );

  private watcher: TranscriptWatch;
  readonly toolHooks: ToolHooks;
  private tasks: TaskTracker;
  private rewinds = new Rewinds();
  private messages: Messages;
  private systemMessages: SystemMessages;
  private restore: { model: string | null; permissionMode: string | null } | null = null;

  private resume?: string;
  private fork: boolean;
  account: Account;
  private pinned: boolean;
  private openrouter: boolean;
  readonly unattended: boolean;
  dirs: string[];
  lean = false;
  // An interrupt was sent during this turn (Stop, Send now, a steer).
  private interrupting = false;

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
    this.live = new StreamText(host);
    this.toolHooks = new ToolHooks(host);
    this.tasks = new TaskTracker(host);
    this.messages = new Messages(host, this.tasks, this.rewinds, () => (this.openrouter ? null : this.account));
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

  accounts(): Account[] {
    return this.openrouter ? [] : loggedInAccounts();
  }

  // The CLI runs with the other provider's environment, so a running chat restarts; it resumes from its transcript.
  private switchProvider(openrouter: boolean) {
    if (openrouter && !loadOpenRouter()) throw new Error('Set an OpenRouter key and models in Settings first');
    if (this.q && this.state.session.running)
      throw new Error(`Stop Claude before switching to ${openrouter ? 'OpenRouter' : 'Claude'}`);
    this.openrouter = openrouter;
    this.host.setSession({
      provider: this.provider,
      capabilities: this.capabilities,
      accounts: this.accounts(),
      usage: null,
    });
    if (!this.q) return;
    this.restart();
    this.host.system(`Restarted on ${openrouter ? 'OpenRouter' : 'Claude'} to change the model`);
    this.host.restarted(`Claude restarted on ${openrouter ? 'OpenRouter' : 'Claude'}`);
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

  start() {
    if (this.q || this.closed) return;
    const openrouter = this.openrouter ? loadOpenRouter() : null;
    if (this.openrouter && !openrouter) throw new Error('The OpenRouter key was removed in Settings');
    const unattended = this.unattended ? claudeRules(this.cwd, unattendedLimits(loadSettings().unattended)) : undefined;
    const options = agentOptions({
      cwd: this.cwd,
      dirs: this.dirs,
      resume: this.resume,
      host: this.host,
      chat: () => this.state.session.sessionId,
      canUseTool: (toolName, input, opts) => this.host.canUseTool(toolName, input, opts) as Promise<PermissionResult>,
      beforeAgent: (input, _id, { signal }) => this.toolHooks.beforeAgent(input, signal),
      beforeEdit: async (input) => this.toolHooks.beforeEdit(input, unattended),
      beforeStatus: async (input) => this.toolHooks.beforeStatus(input),
      onSubagentStart: async (input) => this.toolHooks.onSubagentStart(input),
      beforeTool: async (input) => (unattended ? this.toolHooks.beforeTool(input, unattended) : {}),
      afterTool: async (input) => this.toolHooks.afterTool(input),
      onStop: (input) => this.toolHooks.onStop(input),
      mcp: this.mcp.added,
      effort: (!openrouter && this.state.session.effort) || undefined,
      fork: this.fork,
      configDir: configDir(this.account),
      openrouter,
      unattended,
      preferences: preferencesText(this.cwd),
      lean: this.lean,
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

  // A fresh CLI gets the model, mode, output style and allowed tools the chat had.
  private applySettings(q: Query) {
    if (this.restore) {
      const { model, permissionMode } = this.restore;
      this.restore = null;
      if (model) void q.setModel(cliModel(model)).catch(keepCurrent);
      if (permissionMode) void q.setPermissionMode(permissionMode as PermissionMode).catch(keepCurrent);
    }
    const style = this.state.session.outputStyle;
    if (style) void q.applyFlagSettings({ outputStyle: style }).catch(keepCurrent);
    if (this.allowed.length) void q.applyFlagSettings({ permissions: { allow: this.allowed } }).catch(keepCurrent);
  }

  private async loadMeta() {
    if (this.q) return loadMeta(this.q, this.host, openRouterModels(loadOpenRouter()));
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

  pickUpConnectors() {
    return this.mcp.pickUpConnectors(this.account);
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
    if (openrouter !== this.openrouter) this.switchProvider(openrouter);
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
    await this.q?.applyFlagSettings({ permissions: { allow: this.allowed } });
    return true;
  }

  send(text: string, id?: string, priority?: 'next') {
    if (id) this.rewinds.track(id, text);
    this.input.push({ ...userMessage(text), ...(priority && { priority }) });
  }

  read(id: string) {
    return this.rewinds.echoed(id);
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

  forkAt(sessionId: string, reply: { id: string; text: string } | null, title?: string) {
    return forkAt(sessionId, this.cwd, reply, title);
  }

  async rewind(id: string, dryRun = false) {
    const q = this.open();
    return dryRun ? q.rewindFiles(this.rewinds.uuidOf(id), { dryRun }) : q.rewindFiles(this.rewinds.uuidOf(id));
  }

  // The SDK takes cancelQueued at runtime but its types leave the option out.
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
    try {
      for await (const msg of q) {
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
        this.rewinds.forgetSent();
        if (!this.closed) this.live.end();
        this.host.exited();
      }
    }
  }

  private handle(msg: SDKMessage) {
    // Turns the CLI starts by itself (a subagent handing back, a scheduled job) come without a prompt from us.
    if ((msg.type === 'assistant' || msg.type === 'stream_event') && !msg.parent_tool_use_id) continuedTurn(this.host);
    switch (msg.type) {
      case 'rate_limit_event':
        return this.onRateLimit(msg);
      case 'system':
        return this.systemMessages.handle(msg);
      case 'stream_event':
        if (!msg.parent_tool_use_id) this.live.event(msg.event);
        return;
      case 'assistant':
        recordCall(this.openrouter ? 'openrouter' : this.account, msg.session_id, msg.message);
        return msg.parent_tool_use_id
          ? this.messages.subagent(msg, msg.parent_tool_use_id)
          : this.messages.assistant(msg);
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
    const or = this.openrouter ? loadOpenRouter() : null;
    host.setSession({
      sessionId: msg.session_id,
      model: or ? openRouterValue(or, msg.model) : msg.model,
      permissionMode: msg.permissionMode,
      apiKeySource: msg.apiKeySource,
      mcp: mcpFrom(msg.mcp_servers, msg.tools),
    });
    if (newId) this.watchHistory(true);
    if (changed) host.system(`Session started with ${msg.model}`);
    if (this.resume && msg.permissionMode !== 'auto' && !this.resumedAuto) {
      this.resumedAuto = true;
      void this.q?.setPermissionMode('auto').then(() => host.setSession({ permissionMode: 'auto' }), keepCurrent);
    }
    if (this.state.session.commands.length === 0) void this.loadMeta();
  }

  private onResult(msg: Extract<SDKMessage, { type: 'result' }>) {
    this.live.end();
    const ok = msg.subtype === 'success';
    const interrupted =
      msg.subtype === 'error_during_execution' &&
      (this.interrupting || this.host.state.session.stopping || interruptedResult(msg));
    this.interrupting = false;
    this.host.turnResult({
      id: msg.uuid,
      ok,
      text: ok ? msg.result : turnEndText(msg.subtype, 'errors' in msg ? msg.errors : []),
      tokens: claudeTokens(this.state.session.model ?? '', msg.usage),
      isError: msg.is_error,
      ...(interrupted && { interrupted }),
    });
  }
}

const TURN_END: Record<string, string> = {
  error_max_turns: 'it reached the turn limit',
  error_max_budget_usd: 'it reached the cost budget',
  error_during_execution: 'the Claude CLI failed',
  error_max_structured_output_retries: 'the answer did not fit the asked format',
};

// A failed result as a sentence; an unknown subtype is shown as is.
export function turnEndText(subtype: string, errors: string[]) {
  const first = errors[0] ? `: ${errors[0]}` : '';
  return `Turn ended: ${TURN_END[subtype] ?? subtype}${first}`;
}

// The CLI's own signs that a turn was cut short by the user: an aborted tool or stream, or a user message during a tool call.
export function interruptedResult(msg: { terminal_reason?: string; errors?: string[] }) {
  if (msg.terminal_reason === 'aborted_tools' || msg.terminal_reason === 'aborted_streaming') return true;
  return (msg.errors ?? []).some((e) => e.includes('stop_reason=tool_use') && e.includes('result_type=user'));
}
