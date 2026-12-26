import { randomUUID } from 'node:crypto';
import type { Account, Capabilities, McpServer, Provider } from '../../../../shared/protocol.js';
import { reviewPrompt } from '../../../../shared/build/reviewPrompt.js';
import { errText } from '../../../../shared/util.js';
import type { AgentDriver, AgentHost, BackPoint, DriverFactory, History } from '../types.js';
import {
  answersFor,
  askFor,
  decisionFor,
  elicitationAsk,
  elicitationFor,
  hasFields,
  permissionsAsk,
  permissionsFor,
  policyFor,
  questionsAsk,
  readOnlyCommand,
  type Ask,
} from './approvals.js';
import { NOT_SIGNED_IN } from './binary.js';
import { Checkpoints, copyCheckpoints } from './checkpoints.js';
import { addedDirs, saveAddedDirs } from '../claude/addedDirs.js';
import { codexInstructionFiles } from './instructions.js';
import { addCodexServer, loginCodexServer, toggleCodexServer } from './mcp.js';
import type { McpServerDef } from '../../integrations/mcpClient.js';
import { threadParams } from './options.js';
import { Told } from '../told.js';
import { codexRules, codexSandbox } from './unattended.js';
import { loadSettings, unattendedLimits } from '../../settings.js';
import type {
  ApprovalMethod,
  CodexModel,
  ElicitationParams,
  McpServerStatus,
  PermissionProfile,
  RateLimits,
  Thread,
  Turn,
  UserInput,
  UserInputQuestion,
} from './protocol.js';
import { MEMORY_NEWS } from './events.js';
import { CodexRpc, type RpcHandlers } from './rpc.js';
import { CodexStream } from './stream.js';
import { codexTranscript, noteThread } from './threads.js';
import { codexContextUsage, postCompact, rolloutParts } from './context.js';
import { threadEvents } from './transcripts.js';
import { planUsage } from './usage.js';

// The modes in which a turn can only read.
const READ_MODES = new Set(['readOnly', 'plan', 'dontAsk']);
const USAGE_EVERY = 10 * 60_000;
// The rate limits are the Codex account's, so the chats share one read a minute.
const USAGE_TTL = 60_000;
export function userInput(text: string): UserInput[] {
  const parts = text
    .split(/\[Image: ([^\]]+)\]/)
    .flatMap((s, i): UserInput[] =>
      i % 2 ? [{ type: 'localImage', path: s }] : s.trim() ? [{ type: 'text', text: s, text_elements: [] }] : [],
    );
  return parts.length ? parts : [{ type: 'text', text, text_elements: [] }];
}

// What changed in Memory goes with your message, marked so that the history leaves it out.
const memoryInput = (news: string): UserInput => ({
  type: 'text',
  text: `${MEMORY_NEWS}\n${news}\n</memory-news>`,
  text_elements: [],
});

let lastRead: { at: number; read: Promise<{ rateLimits: RateLimits }> } | null = null;
// What the app-server answers for a thread whose rollout file is gone or was never written.
const NO_THREAD = /no rollout found|thread not found/i;
// How long the process that read the history waits for the chat to start.
const SPARE_MS = 5_000;
// The commands the driver runs itself; the session adds its own.
export const CODEX_COMMANDS = [
  { name: 'clear', description: 'Start a new conversation; the old one becomes a sub-chat' },
];
const MCP_STATUS: Record<string, string> = {
  connected: 'connected',
  authenticationRequired: 'needs-auth',
  failed: 'failed',
  disabled: 'disabled',
};

export const codexDriver =
  (resume?: string, fork = false, unattended = false): DriverFactory =>
  (host) =>
    new CodexDriver(host, resume, fork, unattended);

const promptOf = (turn: Turn) => turn.items.find((i) => i.type === 'userMessage')?.id;

// Runs a chat on `codex app-server`: one process per chat, one thread in it, resumed by thread id when the process ends.
export class CodexDriver implements AgentDriver {
  readonly provider: Provider = 'codex';
  readonly compactEndsTurn = true;
  readonly joinsTurn = true;
  readonly capabilities: Capabilities = {
    rewind: true,
    mcp: true,
    mcpEdit: true,
    connectors: true,
    effort: true,
    stopTask: true,
    subagents: true,
    forkAt: true,
    contextUsage: true,
    addDir: true,
  };
  readonly account: Account = 'main';
  readonly instructionFiles: string[];

  private rpc: CodexRpc | null = null;
  private spare: CodexRpc | null = null;
  private ready: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private stream: CodexStream;
  private threadId: string | undefined;
  // The thread's rollout file, for the context breakdown.
  private rollout: string | null = null;
  private turnId: string | null = null;
  private closed = false;
  private titled: boolean;
  // Bumped by Stop, so a prompt still waiting for the process is dropped.
  private stops = 0;
  private git: string[] | null = null;
  private gitOf = '';
  dirs: string[];
  private memories: Told;
  private steered = new Set<string>();
  private checkpoints = new Checkpoints();
  // The turn each prompt started. One that joined a running turn has none.
  private turns = new Map<string, string>();
  // Where the next turn goes on when the chat went back.
  private point: BackPoint | null = null;
  private models: CodexModel[] = [];
  private asks = new Set<AbortController>();
  private usageTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private host: AgentHost,
    resume?: string,
    private fork = false,
    readonly unattended = false,
  ) {
    this.threadId = resume;
    this.dirs = addedDirs(resume);
    this.memories = new Told(
      () => host.cwd,
      resume,
      (told) => {
        host.setSession({ told });
        this.memories.save(this.threadId);
      },
    );
    this.instructionFiles = codexInstructionFiles(host.cwd);
    this.titled = Boolean(resume) && !fork;
    this.stream = new CodexStream(host, async () => {
      const parts = await this.rolloutParts();
      return parts && postCompact(parts);
    });
  }

  get told() {
    return this.memories.log;
  }

  get attached() {
    return this.rpc !== null;
  }

  accounts(): Account[] {
    return [];
  }

  setAccount() {
    // Codex runs on one account, so there is nothing to move.
  }

  limitHit() {
    return null;
  }

  start() {
    if (this.rpc || this.closed) return;
    const handlers: RpcHandlers = {
      notification: (method, params) => this.onNotification(method, params),
      request: (method, params) => this.onRequest(method, params),
      exit: () => this.lost(),
    };
    const spare = this.spare?.adopt(handlers);
    this.spare = null;
    const rpc = spare ?? new CodexRpc(this.host.cwd, handlers);
    this.rpc = rpc;
    this.ready = this.open(rpc, !spare).catch((err) => {
      if (this.rpc === rpc) this.detach();
      rpc.close();
      this.host.system(`Codex: ${errText(err)}`, true);
      throw err;
    });
    this.ready.catch(() => undefined);
  }

  private async open(rpc: CodexRpc, init: boolean) {
    if (init) await rpc.initialize();
    const { account, requiresOpenaiAuth } = await rpc.request<{ account: unknown; requiresOpenaiAuth: boolean }>(
      'account/read',
      { refreshToken: false },
    );
    if (!account && requiresOpenaiAuth) throw new Error(NOT_SIGNED_IN);
    const params = this.threadStart();
    const method = this.threadId ? (this.fork ? 'thread/fork' : 'thread/resume') : 'thread/start';
    const res = await rpc
      .request<{ thread: Thread; model: string }>(
        method,
        this.threadId ? { threadId: this.threadId, ...params, ...(!this.fork && { excludeTurns: true }) } : params,
      )
      .catch((err) => {
        if (method === 'thread/resume' && NO_THREAD.test(errText(err))) this.host.task?.lost(errText(err));
        throw err;
      });
    if (this.fork && this.threadId) await copyCheckpoints(this.threadId, res.thread.id);
    if (this.fork) this.host.system('Forked into a new chat');
    this.fork = false;
    if (this.dirs.length && res.thread.id !== this.threadId) void saveAddedDirs(res.thread.id, this.dirs);
    this.threadId = res.thread.id;
    this.rollout = res.thread.path ?? null;
    this.memories.save(res.thread.id);
    this.host.setSession({
      sessionId: res.thread.id,
      model: res.model,
      permissionMode: this.mode,
      commands: CODEX_COMMANDS,
    });
    void noteThread(res.thread.id, { cwd: this.host.cwd, ...(res.thread.path && { path: res.thread.path }) });
    void this.loadModels(rpc);
    void this.loadUsage();
    clearInterval(this.usageTimer);
    this.usageTimer = setInterval(() => void this.loadUsage(), USAGE_EVERY);
    this.usageTimer.unref?.();
  }

  private sandbox() {
    return this.unattended
      ? codexSandbox(codexRules(this.host.cwd, unattendedLimits(loadSettings().unattended)))
      : null;
  }

  private threadStart() {
    const params = threadParams(
      this.host.state.session.id,
      this.memories.start(),
      this.host.tree?.rules(),
      Boolean(this.host.task),
    );
    const job = this.sandbox();
    if (job)
      return {
        cwd: this.host.cwd,
        ...params,
        approvalPolicy: job.approvalPolicy,
        config: { ...params.config, ...job.config },
      };
    const { approvalPolicy, sandbox } = policyFor(this.mode);
    return { cwd: this.host.cwd, approvalPolicy, sandbox, ...params };
  }

  // A sandbox policy on a turn replaces the thread's permission profile, so an unattended turn sends only its approval policy.
  private turnPolicy() {
    if (this.unattended) return { approvalPolicy: 'never' as const };
    const { approvalPolicy, sandboxPolicy } = policyFor(this.mode, [
      ...this.gitDirs(),
      ...this.dirs,
      ...(this.host.tree?.dir ? this.host.tree.linked : []),
    ]);
    return { approvalPolicy, sandboxPolicy };
  }

  // Codex runs commands in its own sandbox and does not say beforehand what they write, so a chat that may write gets its
  // worktree before the turn. The sandbox then keeps the shared checkout read-only.
  private async folder() {
    const { tree, cwd } = this.host;
    if (!tree || tree.own) return cwd;
    if (!READ_MODES.has(this.mode)) await tree.ensure();
    return tree.folder ?? cwd;
  }

  private gitDirs() {
    const cwd = this.host.tree?.folder ?? this.host.cwd;
    if (this.git && this.gitOf === cwd) return this.git;
    this.gitOf = cwd;
    const r = Bun.spawnSync(['git', 'rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], {
      cwd,
      stderr: 'ignore',
    });
    this.git = r.success ? [...new Set(r.stdout.toString().split('\n').filter(Boolean))] : [];
    return this.git;
  }

  private get mode() {
    return this.host.state.session.permissionMode ?? 'auto';
  }

  private async loadModels(rpc: CodexRpc) {
    try {
      const { data } = await rpc.request<{ data: CodexModel[] }>('model/list', {});
      this.models = data.filter((m) => !m.hidden);
      this.host.setSession({
        models: this.models.map((m) => ({
          value: m.id,
          displayName: m.displayName,
          description: m.description,
          efforts: m.supportedReasoningEfforts.map((e) => e.reasoningEffort),
          defaultEffort: m.defaultReasoningEffort,
        })),
      });
    } catch (err) {
      process.stderr.write(`codex model/list failed: ${errText(err)}\n`);
    }
  }

  private async loadUsage() {
    const rpc = this.rpc;
    if (!rpc) return;
    try {
      const now = Date.now();
      if (!lastRead || now - lastRead.at >= USAGE_TTL) {
        const fresh = { at: now, read: rpc.request<{ rateLimits: RateLimits }>('account/rateLimits/read') };
        fresh.read.catch(() => {
          if (lastRead === fresh) lastRead = null;
        });
        lastRead = fresh;
      }
      const { rateLimits } = await lastRead.read;
      if (rpc === this.rpc) this.host.setSession({ usage: planUsage(rateLimits) });
    } catch (err) {
      process.stderr.write(`codex rateLimits failed: ${errText(err)}\n`);
    }
  }

  refreshUsage() {
    return this.loadUsage();
  }

  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC params differ per method; each handler reads its method's own fields with optional chaining
  private onNotification(method: string, params: any) {
    if (method === 'turn/started' && (!params.threadId || params.threadId === this.threadId))
      this.turnBegan(params.turn.id);
    else if (method === 'turn/completed' && params.turn?.id === this.turnId) this.turnId = null;
    else if (method === 'item/started' && params.item?.type === 'fileChange')
      this.checkpoints.keep(this.host.tree?.folder ?? this.host.cwd, params.item.changes);
    else if (method === 'account/rateLimits/updated')
      return this.host.setSession({ usage: planUsage(params.rateLimits) });
    try {
      void this.stream.handle(method, params);
    } catch (err) {
      process.stderr.write(`codex ${method} failed: ${err instanceof Error ? err.stack : String(err)}\n`);
    }
  }

  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC params differ per method; each handler reads its method's own fields with optional chaining
  private async onRequest(method: string, params: any): Promise<unknown> {
    switch (method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval':
        return this.approve(method, params);
      case 'item/tool/requestUserInput':
        return this.answer(params.questions);
      case 'item/permissions/requestApproval':
        return this.grant(params);
      case 'mcpServer/elicitation/request':
        return this.elicit(params);
      default:
        throw new Error(`Unsupported request ${method}`);
    }
  }

  private async prompt(ask: Ask, always = false) {
    const ac = new AbortController();
    this.asks.add(ac);
    try {
      const d = await this.host.ask(ask.tool, ask.input, {
        signal: ac.signal,
        title: ask.title,
        description: ask.detail,
        ...(always && { suggestions: [{ type: 'acceptForSession' }] }),
      });
      // Codex takes a refusal without a reason, so the user's words follow as a message in the same turn.
      if (d.behavior === 'deny' && d.note) this.send(d.message, undefined, 'next');
      return { d, cancelled: ac.signal.aborted };
    } finally {
      this.asks.delete(ac);
    }
  }

  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC params differ per method; each handler reads its method's own fields with optional chaining
  private async approve(method: ApprovalMethod, params: any) {
    if (
      method === 'item/commandExecution/requestApproval' &&
      this.mode === 'default' &&
      readOnlyCommand(params.command ?? '')
    )
      return { decision: 'accept' };
    const { d, cancelled } = await this.prompt(askFor(method, params, this.stream.files), true);
    return { decision: decisionFor(d, cancelled) };
  }

  private async answer(questions: UserInputQuestion[]) {
    const { d } = await this.prompt(questionsAsk(questions));
    return answersFor(questions, d);
  }

  private async grant(params: { reason: string | null; permissions: PermissionProfile }) {
    const { d, cancelled } = await this.prompt(permissionsAsk(params), true);
    return permissionsFor(params.permissions, d, cancelled);
  }

  private async elicit(params: ElicitationParams) {
    if (hasFields(params)) {
      this.host.system(`${params.serverName} asked for form input, which Mekk does not show yet`);
      return elicitationFor(null, false);
    }
    const { d, cancelled } = await this.prompt(elicitationAsk(params));
    return elicitationFor(d, cancelled);
  }

  private abortAsks() {
    for (const ac of this.asks) ac.abort();
  }

  private detach() {
    clearInterval(this.usageTimer);
    this.abortAsks();
    this.stream.end();
    this.rpc = null;
    this.ready = null;
    this.turnId = null;
  }

  private async live() {
    await this.ready;
    if (!this.rpc) throw new Error('The codex process ended');
    return this.rpc;
  }

  private lost() {
    if (!this.rpc) return;
    this.detach();
    if (!this.closed) this.host.exited();
  }

  send(text: string, id?: string, priority?: 'next') {
    this.start();
    const title = !this.titled;
    this.titled = true;
    const stops = this.stops;
    this.queue = this.queue.then(() => this.deliver(text, priority === 'next', title, stops, id));
  }

  // A message sent mid-turn joins the running turn; otherwise it starts one.
  private async deliver(text: string, steer: boolean, title = false, stops = this.stops, id?: string) {
    try {
      const rpc = await this.live();
      if (this.point) await this.branch(rpc, this.point);
      const news = await this.memories.news();
      const input = [...userInput(text), ...(news ? [memoryInput(news)] : [])];
      // A new thread has its id only once the process is ready.
      if (title && this.threadId)
        void noteThread(this.threadId, { cwd: this.host.cwd, summary: text.replace(/\s+/g, ' ').trim().slice(0, 80) });
      if (stops !== this.stops)
        return this.host.turnResult({ id: randomUUID(), ok: false, text: 'Stopped', isError: true });
      // A steer that misses because the turn ended starts a new turn with the text.
      if (steer && (await this.steer(rpc, input))) {
        if (id) this.steered.add(id);
        return void (id && this.host.taken(id));
      }
      const cwd = await this.folder();
      const { turn } = await rpc.request<{ turn: { id: string } }>('turn/start', {
        threadId: this.threadId,
        cwd,
        input,
        ...this.turnPolicy(),
        ...this.modelParams(),
      });
      this.turnBegan(turn.id);
      if (id) this.turns.set(id, turn.id);
      // Stop came while the turn was starting.
      if (stops !== this.stops)
        return void (await rpc.request('turn/interrupt', { threadId: this.threadId, turnId: turn.id }));
      if (steer && !this.host.state.session.running) this.host.turnStarted('Codex started a turn for your message');
    } catch (err) {
      this.host.turnResult({ id: randomUUID(), ok: false, text: errText(err), isError: true });
    }
  }

  private turnBegan(id: string) {
    this.turnId = id;
    if (this.threadId) this.checkpoints.begin(this.threadId, id);
  }

  private async steer(rpc: CodexRpc, input: UserInput[]) {
    if (!this.turnId) return false;
    try {
      await rpc.request('turn/steer', { threadId: this.threadId, input, expectedTurnId: this.turnId });
      return true;
    } catch {
      return false;
    }
  }

  // An effort the model does not list is left out, so the model keeps its own default. Reasoning summaries only stream when asked for.
  private modelParams() {
    const { model, effort } = this.host.state.session;
    const info = this.models.find((m) => m.id === model);
    return {
      summary: 'auto',
      ...(model && { model }),
      ...(effort && info?.supportedReasoningEfforts.some((e) => e.reasoningEffort === effort) && { effort }),
    };
  }

  dropInput() {
    return 0;
  }

  read(id: string) {
    return this.steered.has(id);
  }

  compact() {
    this.start();
    this.queue = this.queue.then(async () => {
      try {
        const rpc = await this.live();
        if (this.point) await this.branch(rpc, this.point);
        await rpc.request('thread/compact/start', { threadId: this.threadId });
      } catch (err) {
        this.host.compactFailed(errText(err));
        this.host.turnResult({ id: randomUUID(), ok: true, text: '', isError: false });
      }
    });
  }

  private async startThread(rpc: CodexRpc) {
    const { thread } = await rpc.request<{ thread: Thread }>('thread/start', this.threadStart());
    this.moveTo(thread);
  }

  private moveTo(thread: Thread) {
    this.threadId = thread.id;
    this.rollout = thread.path ?? null;
    if (this.dirs.length) void saveAddedDirs(thread.id, this.dirs);
    this.turnId = null;
    this.memories.save(thread.id);
    this.host.setSession({ sessionId: thread.id });
    void noteThread(thread.id, { cwd: this.host.cwd, ...(thread.path && { path: thread.path }) });
  }

  // Goes on in a copy of the thread up to the point, so the old thread keeps what was taken back.
  private async branch(rpc: CodexRpc, point: BackPoint) {
    if (!this.threadId || !point.after) await this.startThread(rpc);
    else {
      const threadId = await this.forkThread(this.threadId, () => point.after ?? undefined);
      const params = { threadId, ...this.threadStart(), excludeTurns: true };
      this.moveTo((await rpc.request<{ thread: Thread }>('thread/resume', params)).thread);
    }
    this.wentOn();
  }

  private wentOn() {
    if (!this.point) return;
    this.point = null;
    this.host.wentOn();
  }

  async pointBefore(id: string): Promise<BackPoint> {
    const { turns, at } = await this.turnOf(id);
    return { prompt: promptOf(turns[at]) ?? id, after: turns[at - 1]?.id ?? null };
  }

  private async turnOf(id: string) {
    const turn = this.turns.get(id);
    if (!this.threadId || !turn) throw new Error('That message is not saved yet');
    const params = { threadId: this.threadId, includeTurns: true };
    const { thread } = await (await this.opened()).request<{ thread: Thread }>('thread/read', params);
    const at = thread.turns.findIndex((t) => t.id === turn);
    if (at < 0) throw new Error('That message is not saved yet');
    return { threadId: this.threadId, turns: thread.turns, at };
  }

  private opened() {
    this.start();
    return this.live();
  }

  goTo(point: BackPoint | null) {
    this.point = point;
  }

  // /clear starts a new thread in the same process; the old thread becomes a sub-chat.
  clear() {
    this.start();
    this.queue = this.queue.then(async () => {
      try {
        const rpc = await this.live();
        await this.startThread(rpc);
        this.titled = false;
        this.wentOn();
        this.host.turnResult({ id: randomUUID(), ok: true, text: '', isError: false });
      } catch (err) {
        this.host.turnResult({ id: randomUUID(), ok: false, text: errText(err), isError: true });
      }
    });
  }

  // Each turn carries its sandbox, so the next turn can write to the new folders.
  setDirs(dirs: string[]) {
    this.dirs = dirs;
    if (this.threadId) void saveAddedDirs(this.threadId, dirs);
  }

  command(name: string) {
    this.host.system(`/${name} is not available on Codex`);
    return true;
  }

  review(target: 'local' | number) {
    this.send(reviewPrompt(target));
  }

  async interrupt() {
    this.stops++;
    this.abortAsks();
    const rpc = this.rpc;
    if (rpc && this.turnId) await rpc.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId });
  }

  async setModel(model: string) {
    return { model };
  }

  async setEffort() {
    // Each turn reads the effort from the session.
  }

  async setPermissionMode() {
    // Each turn reads the mode from the session.
  }

  async allow() {
    return false;
  }

  // When the chat went back already, the files of the turns after that point are back.
  async rewind(id: string, dryRun = false) {
    const { threadId, turns, at } = await this.turnOf(id);
    const { point } = this;
    const end = point ? turns.findIndex((t) => t.id === point.after) + 1 : turns.length;
    const from = turns.slice(at, end).map((t) => t.id);
    return this.checkpoints.rewind(threadId, from, dryRun);
  }

  // A new thread holding this one through the turn with the reply, or all of it without one; returns its id.
  // In a process of its own: the one that forks a thread keeps writing it, so the new chat could not resume it.
  forkAt(sessionId: string, reply: { id: string } | null, title: string): Promise<string> {
    if (!reply) return this.forkThread(sessionId, null, title);
    const turnOf = (thread: Thread) => thread.turns.find((t) => t.items.some((i) => i.id === reply.id))?.id;
    return this.forkThread(sessionId, turnOf, title);
  }

  private async forkThread(threadId: string, last: ((t: Thread) => string | undefined) | null, title?: string) {
    const rpc = await CodexRpc.openQuiet(this.host.cwd);
    try {
      let lastTurnId: string | undefined;
      if (last) {
        const { thread } = await rpc.request<{ thread: Thread }>('thread/read', { threadId, includeTurns: true });
        lastTurnId = last(thread);
        if (!lastTurnId) throw new Error('That reply is not saved yet');
      }
      const res = await rpc.request<{ thread: Thread }>('thread/fork', {
        threadId,
        ...(lastTurnId && { lastTurnId }),
        excludeTurns: true,
      });
      await copyCheckpoints(threadId, res.thread.id);
      await noteThread(res.thread.id, {
        cwd: this.host.cwd,
        ...(title && { summary: title }),
        ...(res.thread.path && { path: res.thread.path }),
      });
      return res.thread.id;
    } finally {
      await rpc.close();
    }
  }

  async stopTask(toolUseId: string) {
    const rpc = this.rpc;
    const running = this.stream.runningTurn(toolUseId);
    if (!rpc || !running) return false;
    try {
      await rpc.request('turn/interrupt', running);
      return true;
    } catch {
      return false;
    }
  }

  async loadContextUsage() {
    const { context, contextWindow } = this.host.state.session;
    this.host.setSession({ contextUsage: codexContextUsage(await this.rolloutParts(), context, contextWindow) });
  }

  private async rolloutParts() {
    const file = this.rollout ?? (this.threadId ? codexTranscript(this.threadId) : null);
    if (!file) return null;
    try {
      return rolloutParts((await Bun.file(file).text()).split('\n'));
    } catch {
      return null;
    }
  }

  async mcpStatus(): Promise<McpServer[] | null> {
    this.start();
    const { data } = await (await this.live()).request<{ data: McpServerStatus[] }>('mcpServerStatus/list', {
      threadId: this.threadId,
    });
    return data.map((s) => ({
      name: s.name,
      status: MCP_STATUS[s.runtimeStatus ?? ''] ?? 'pending',
      ...(s.serverInfo && { version: s.serverInfo.version }),
      ...(s.toolsError && { error: s.toolsError }),
      tools: Object.values(s.tools).flatMap((t) =>
        t
          ? [
              {
                name: t.name,
                description: t.description ?? undefined,
                readOnly: t.annotations?.readOnlyHint ?? undefined,
                destructive: t.annotations?.destructiveHint ?? undefined,
              },
            ]
          : [],
      ),
    }));
  }

  async reconnectMcp() {
    this.start();
    await (await this.live()).request('config/mcpServer/reload');
  }

  async toggleMcp(name: string, enabled: boolean) {
    this.start();
    await toggleCodexServer(await this.live(), name, enabled);
  }

  async addMcp(name: string, def: unknown) {
    this.start();
    try {
      await addCodexServer(await this.live(), name, def as McpServerDef);
      return {};
    } catch (err) {
      return { error: errText(err) };
    }
  }

  async loginMcp(name: string) {
    this.start();
    return loginCodexServer(await this.live(), name, this.threadId);
  }

  // The thread is read through a short-lived process, so a reopened chat starts none until its first prompt.
  // A chat viewed right after takes that process over in start() instead of starting a second one.
  async loadHistory(): Promise<History | null> {
    if (!this.threadId) return null;
    const rpc = await CodexRpc.openQuiet(this.host.cwd).catch(() => null);
    if (!rpc) return null;
    try {
      const { thread } = await rpc.request<{ thread: Thread }>('thread/read', {
        threadId: this.threadId,
        includeTurns: true,
      });
      const events = await threadEvents(thread, rpc);
      for (const t of thread.turns) {
        const prompt = promptOf(t);
        if (prompt) this.turns.set(prompt, t.id);
      }
      this.keepSpare(rpc);
      return { events, context: null, cache: null };
    } catch {
      rpc.close();
      return null;
    }
  }

  private keepSpare(rpc: CodexRpc) {
    this.spare?.close();
    this.spare = rpc;
    setTimeout(() => {
      if (this.spare !== rpc) return;
      this.spare = null;
      rpc.close();
    }, SPARE_MS);
  }

  watchHistory() {
    // Codex history is only read on demand, through loadHistory.
  }

  settled() {
    if (this.threadId) void noteThread(this.threadId, { cwd: this.host.cwd });
    void this.loadUsage();
  }

  kill() {
    const rpc = this.rpc;
    this.detach();
    rpc?.close();
    this.host.exited();
  }

  close() {
    this.closed = true;
    this.spare?.close();
    this.spare = null;
    const rpc = this.rpc;
    this.detach();
    rpc?.close();
  }
}
