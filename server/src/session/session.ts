import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  Account,
  Provider,
  ChatEvent,
  RewindPreview,
  RunOp,
  ServerMessage,
  ServerState,
  SessionInfo,
  SubVia,
} from '../../../shared/protocol.js';
import type {
  AgentDriver,
  AgentHost,
  AskOptions,
  ChatBuilds,
  Cron,
  DriverFactory,
  History,
  TaskLink,
  TurnResult,
} from '../agent/types.js';
import { resumePrompt, type Stopped } from './resume.js';
import { Approvals } from './approvals.js';
import { EventLog } from './eventLog.js';
import { blockedRule, uploadDir } from './events.js';
import { expandChatMentions } from './chatMentions.js';
import { Mcp } from './mcp.js';
import { Mode } from './mode.js';
import { MessageQueue } from './messageQueue.js';
import { Compaction } from './compaction.js';
import { parseFindings, reviewTarget, saveFindings } from './build/findings.js';
import { Review } from './build/review.js';
import { Prompts } from './prompts.js';
import { PR_URL, createsPr } from './build/pr.js';
import { errText } from '../../../shared/util.js';
import { SKETCH_COMMAND, sketchPrompt } from '../../../shared/text/sketches.js';
import { DIAGRAM_COMMAND, diagramPrompt } from '../../../shared/text/diagram.js';
import { changesBuild } from '../../../shared/build/build.js';
import { SPEC_REVIEW_COMMAND, SPEC_START, specReviewPrompt } from '../../../shared/build/specTasks.js';
import { promptOnDisk } from '../workspace/mekk.js';
import { PlanActs } from './build/plan/planActs.js';
import { RunLinks } from './build/runLinks.js';
import { BuildLoop } from './build/loop/build.js';
import { SESSION_COMMANDS, sessionCommands, withSessionCommands } from './commands.js';
import { Runs } from './build/runs.js';
import { SessionSettings } from './settings.js';
import { Stopper } from './stopper.js';
import { Turn } from './turn.js';
import { UsageLimit } from './usageLimit.js';
import { Wakeups } from './wakeups.js';
import { codeDirAfterEdit } from '../workspace/codeDir.js';
import { linkedTree, treeInfo, type ChatTree } from '../workspace/chatTree.js';

export const READ_ONLY = "This chat's folder no longer exists, so it is read-only.";
export const ARCHIVED = 'This chat is archived. Restore it to write in it.';
// The tools whose call carries a review's findings.
const FINDINGS_TOOLS = new Set(['ReportFindings', 'mcp__agentview__report_findings']);

// The modes that change files without asking.
const CHANGES = new Set(['auto', 'acceptEdits']);

export class AgentSession implements AgentHost {
  readonly driver: AgentDriver;
  closed = false;
  crons: Cron[] = [];
  id = randomUUID();
  title = '';
  // The first session the chat had; it stays while /clear and build tasks move the chat to new sessions.
  firstSession: string | null = null;
  // The session id of the chat that started this build chat with start_build.
  spawnedBy: string | null = null;
  // The session id of the chat this side chat was copied from with /subtask.
  sideOf: string | null = null;
  // Events before this index are a side fork's copied history, so the first prompt after it names the chat.
  titleFrom = 0;
  onIdle: (() => void) | null = null;
  onJobTurn: ((runId: string, failed: boolean) => void) | null = null;
  created = Date.now();
  state: ServerState;
  failed = false;
  tree: ChatTree | null = null;
  // The host replaces this with the one it saves; a chat without a host keeps its runs in memory.
  runs = new Runs();
  // The host sets the provider registry's lookups, which a session must not import.
  transcriptPath: (id: string) => string | null = () => null;
  resumeLine: (provider: Provider, cwd: string, sessionId: string, account: Account) => string | null = () => null;
  // The host saves the link when a /clear moves the chat to a new session.
  onSubChat: (child: string, parent: string, via: SubVia) => void = () => undefined;
  readonly approvals: Approvals;
  readonly log: EventLog;
  readonly waiting = new MessageQueue(this);
  readonly turn = new Turn(this);
  readonly settings = new SessionSettings(this);
  readonly mode = new Mode(this);
  readonly mcp = new Mcp(this);
  readonly usage = new UsageLimit(this);
  readonly wakeups = new Wakeups(this);
  readonly links = new RunLinks(this);
  readonly build = new BuildLoop(this);
  readonly plans = new PlanActs(this);
  readonly compaction = new Compaction(this);
  readonly prompts = new Prompts(this);
  readonly stopper = new Stopper(this);
  readonly review = new Review(this);
  private listeners = new Set<(m: ServerMessage) => void>();
  // PR number or "local" of the last /code-review, so a ReportFindings call knows what it reviewed.
  private reviewTarget: string | null = null;
  private reported = new Set<string>();
  private sent: Pick<SessionInfo, 'commands' | 'mcp'> | null = null;
  // How the /clear that left the queue started, until the provider reports the new session id.
  private clearing: SubVia | null = null;
  constructor(
    public cwd: string,
    driver: DriverFactory,
    sessionId: string | null = null,
    // Set for the session of a build's task.
    readonly task: TaskLink | null = null,
  ) {
    this.state = {
      session: {
        id: this.id,
        sessionId,
        model: null,
        effort: 'medium',
        cwd,
        running: false,
        permissionMode: 'auto',
        apiKeySource: null,
        models: [],
        commands: SESSION_COMMANDS,
        cache: null,
        context: null,
        compacting: false,
        stopping: false,
        mcp: [],
        pr: null,
        account: 'main',
        accounts: [],
      },
      status: 'Idle',
      events: [],
      pending: [],
      recentFiles: [],
    };
    this.approvals = new Approvals(this.state, (m) => this.emit(m));
    this.approvals.changes = () => CHANGES.has(this.mode.own);
    this.approvals.goOn = (changes) =>
      this.setPermissionMode(!changes ? 'default' : CHANGES.has(this.mode.own) ? this.mode.own : 'acceptEdits');
    this.approvals.planDone = () => this.mode.planDone();
    this.log = new EventLog(
      this.state,
      (m) => this.emit(m),
      (ev) => this.pushEvent(ev),
    );
    this.driver = driver(this);
    this.state.session.provider = this.driver.provider;
    this.state.session.capabilities = this.driver.capabilities;
    this.state.session.commands = sessionCommands(this.driver.capabilities.forkAt, this.driver.capabilities.builds);
    this.state.session.instructionFiles = this.driver.instructionFiles;
    this.state.session.account = this.driver.account;
    this.state.session.accounts = this.driver.accounts();
    if (this.driver.dirs) this.state.session.dirs = this.driver.dirs;
    this.setResumeCommand();
  }

  // The state for a client that opens the chat, with accounts logged in since the chat started.
  view(limit?: number) {
    this.state.session.accounts = this.driver.accounts();
    return this.log.window(limit);
  }

  before(id: string, limit?: number) {
    return this.log.before(id, limit);
  }

  onMessage(fn: (m: ServerMessage) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(m: ServerMessage) {
    if (m.type === 'pending' || m.type === 'resolved')
      this.links.waitingOnUser(this.state.pending.some((r) => !r.until));
    if (m.type === 'event' && m.event.kind === 'agent') {
      this.build.steps.agent(m.event);
      this.build.helpers.noteEnd(m.event);
    }
    for (const l of this.listeners) l(m);
  }

  pushEvent(ev: ChatEvent, opts?: { release?: boolean }) {
    this.log.add(ev);
    if (ev.kind === 'user' && !changesBuild(ev.text)) this.runs.answer(this.id);
    this.emit({ type: 'event', event: ev });
    this.noteTool(ev);
    if (ev.kind === 'tool_result' && !ev.parent && opts?.release !== false) this.waiting.stepEnded();
  }

  private noteTool(ev: ChatEvent) {
    if (ev.kind === 'tool_use' && FINDINGS_TOOLS.has(ev.name) && !this.reported.has(ev.id)) {
      this.reported.add(ev.id);
      this.reportFindings(ev.input);
    }
    if (ev.kind === 'tool_use') this.build.steps.tool(ev);
    if (ev.kind !== 'tool_result' || ev.parent) return;
    void this.build.specChanged();
    const pr = PR_URL.exec(ev.text)?.[1];
    const use = pr ? this.log.get(ev.toolUseId) : undefined;
    if (pr && use && createsPr(use)) this.setSession({ pr: Number(pr) });
  }

  queueNext(text: string, id?: string, voice?: boolean) {
    return this.prompts.queueNext(text, id, voice);
  }

  sendNow(id: string) {
    return this.prompts.sendNow(id);
  }

  unqueue(id: string) {
    return this.waiting.remove(id);
  }

  system(text: string, error?: boolean, reset?: number, from?: string) {
    this.pushEvent({
      id: randomUUID(),
      kind: 'system',
      text,
      at: Date.now(),
      ...(error && { error }),
      ...(reset && { reset }),
      ...(from && { from }),
    });
  }

  unsent(text: string, id?: string) {
    this.pushEvent({ id: randomUUID(), kind: 'system', text, at: Date.now(), error: true, ...(id && { unsent: id }) });
  }

  setStatus(text: string, { done, next }: { done?: string; next?: string[] } = {}) {
    this.state.status = text;
    this.emit({ type: 'status', text });
    const at = Date.now();
    this.pushEvent({ id: randomUUID(), kind: 'status', text, at, ...(done && { done }), ...(next && { next }) });
  }

  phoneAlarm: AgentHost['phoneAlarm'] = async () => 'No phone connected: tell the user to open Mekk on the phone';

  lookAtPage?: AgentHost['lookAtPage'];

  openFile(file: string, line?: number) {
    this.emit({ type: 'open_file', path: file, ...(line && { line }) });
  }
  startBuild?: (cwd: string, line: string, from?: string | null) => Promise<string>;
  approveBuild?: (from: string, chat?: string) => Promise<string>;
  // Starts the build of an approved plan in this chat.
  startPlan?: (
    slug: string,
    how: { until?: number; more?: string | true; auto?: boolean; helpers?: number },
  ) => Promise<void>;
  builds?: ChatBuilds;

  private setResumeCommand() {
    const { sessionId, account } = this.state.session;
    this.state.session.resumeCommand = sessionId
      ? this.resumeLine(this.driver.provider, this.cwd, sessionId, account)
      : null;
  }

  setSession(patch: Partial<SessionInfo>) {
    const wasRunning = this.state.session.running;
    if (patch.sessionId) this.cleared(patch.sessionId);
    if (patch.running !== undefined && patch.running !== wasRunning)
      patch = { ...patch, turn: patch.running ? { startedAt: Date.now(), tokens: 0 } : null };
    if (patch.permissionMode === 'plan') this.mode.planning();
    this.state.session = {
      ...this.state.session,
      ...patch,
      ...(patch.commands && { commands: withSessionCommands(patch.commands, this.driver.capabilities.forkAt) }),
    };
    if ('sessionId' in patch || 'account' in patch || 'provider' in patch) this.setResumeCommand();
    if (patch.sessionId) this.runs.bind(this.id, patch.sessionId);
    if (wasRunning && patch.running === false) this.settled();
    if (patch.sessionId) {
      this.tree?.save();
      this.review.bind(patch.sessionId);
      this.mode.bind(patch.sessionId);
    }
    this.sendSession(patch);
  }

  private cleared(id: string) {
    const oldId = this.state.session.sessionId;
    if (id === oldId || !this.clearing) return;
    if (oldId) this.onSubChat(id, oldId, this.clearing);
    this.clearing = null;
  }

  private settled() {
    this.driver.settled();
    void this.readTree();
  }

  private sendSession(patch: Partial<SessionInfo>) {
    const { commands, mcp, ...rest } = this.state.session;
    const last = this.sent;
    const now = { commands, mcp };
    this.sent = now;
    // Commands and MCP tool lists are large, so they go only when a patch set them to something new.
    const changed = (key: 'commands' | 'mcp') =>
      !last || (key in patch && now[key] !== last[key] && JSON.stringify(now[key]) !== JSON.stringify(last[key]));
    this.emit({
      type: 'session',
      session: { ...rest, ...(changed('commands') && { commands }), ...(changed('mcp') && { mcp }) },
    });
  }

  // The chat's worktree was made or removed: the code pane, the file routes and the agent follow.
  treeChanged() {
    const { tree } = this;
    if (!tree) return;
    if (!tree.own) this.setSession({ workDir: tree.folder ?? null });
    if (tree.dir) this.driver.treeMade?.();
    void this.readTree();
  }

  async readTree() {
    const linked = this.tree?.dir ?? this.state.session.workDir;
    const tree = await treeInfo(this.codeDir, !linked && !(await linkedTree(this.cwd)));
    if (!this.closed && JSON.stringify(tree) !== JSON.stringify(this.state.session.tree ?? null))
      this.setSession({ tree });
  }

  get codeDir() {
    return this.state.session.workDir ?? this.cwd;
  }

  noteFile(fromCwd: string, source: 'tool' | 'watcher') {
    const abs = path.resolve(this.cwd, fromCwd);
    if (source === 'tool' && !this.tree?.dir) {
      const now = this.state.session.workDir ?? undefined;
      const workDir = codeDirAfterEdit(abs, this.cwd, now);
      if (workDir !== now) this.setSession({ workDir: workDir ?? null });
    }
    const rel = path.relative(this.codeDir, abs);
    this.state.recentFiles = [rel, ...this.state.recentFiles.filter((f) => f !== rel)].slice(0, 30);
    this.emit({ type: 'file_changed', path: rel, source });
  }

  captureEdit(file: string) {
    this.review.capture(file);
  }

  watchHistory(on: boolean) {
    this.driver.watchHistory(on);
  }

  replaceHistory(h: History) {
    this.log.replace(h, this.waiting.queued, this.review.cards);
  }

  async loadHistory() {
    const h = await this.driver.loadHistory();
    // Nothing of a chat runs before it opens, so an agent its history leaves running ended with the last process.
    if (h) {
      this.log.append(h);
      this.log.orphanRunning();
    }
  }

  close() {
    this.closed = true;
    this.stopper.close();
    this.links.endAll();
    this.wakeups.close();
    this.waiting.close();
    this.listeners.clear();
    this.approvals.denyAll();
    this.driver.close();
  }

  get archived() {
    return Boolean(this.state.session.archived);
  }

  start() {
    if (this.archived) return;
    this.driver.start();
  }

  async refreshUsage() {
    await this.driver.refreshUsage?.();
  }

  async loadContextUsage() {
    await this.driver.loadContextUsage?.();
  }

  setModel(model: string) {
    return this.settings.setModel(model);
  }

  setEffort(level: string) {
    return this.settings.setEffort(level);
  }

  setOutputStyle(style: string) {
    return this.settings.setOutputStyle(style);
  }

  setAccount(a: string) {
    this.settings.setAccount(a);
  }

  setPermissionMode(mode: string) {
    return this.settings.setPermissionMode(mode);
  }

  setReview(on: boolean) {
    this.settings.setReview(on);
  }

  setDirs(dirs: string[]) {
    return this.settings.setDirs(dirs);
  }

  canUseTool(toolName: string, input: Record<string, unknown>, opts: AskOptions) {
    if (toolName.endsWith('__set_status')) return Promise.resolve({ behavior: 'allow' as const, updatedInput: input });
    const said = this.task?.settled(toolName, input);
    if (said) return Promise.resolve({ behavior: 'allow' as const, updatedInput: input });
    if (said === false)
      return Promise.resolve({
        behavior: 'deny' as const,
        message: 'The user refused this command before the build started. Do the task without it.',
      });
    return this.approvals.ask(toolName, input, opts);
  }

  ask(toolName: string, input: Record<string, unknown>, opts: AskOptions) {
    return this.approvals.ask(toolName, input, opts);
  }

  answerPermission(id: string, allow: boolean, always?: boolean, note?: string, read?: boolean, changes?: boolean) {
    this.approvals.answerPermission(id, allow, always, note, read, changes);
  }

  eventById(id: string) {
    return this.log.get(id);
  }

  agentOf(toolUseId: string) {
    return this.log.agent(toolUseId);
  }

  blocked(toolUseId: string, tool: string, reason: string) {
    const rule = blockedRule(this.log.get(toolUseId), tool);
    if (rule)
      this.pushEvent({ id: `${toolUseId}:blocked`, kind: 'blocked', rule, reason, allowed: false, at: Date.now() });
  }

  uploadRefused(toolUseId: string, text: string) {
    const dir = uploadDir(this.log.get(toolUseId), text);
    if (!dir || !this.driver.addDir || this.state.session.dirs?.includes(dir)) return;
    const reason = `The upload needs access to the folder ${dir}`;
    this.pushEvent({
      id: `${toolUseId}:blocked`,
      kind: 'blocked',
      rule: `Folder ${dir}`,
      reason,
      allowed: false,
      dir,
      at: Date.now(),
    });
  }

  async allowBlocked(id: string) {
    const ev = this.log.get(id);
    if (ev?.kind !== 'blocked' || ev.allowed) return;
    if (ev.dir) {
      await this.driver.addDir?.(ev.dir);
      // A second tap came in while the folder was added.
      if (ev.allowed) return;
      this.setSession({ dirs: [...new Set([...(this.state.session.dirs ?? []), ev.dir])] });
      this.log.allow(ev.rule);
      void this.prompts.queueNext(`I added the folder ${ev.dir} to this chat. Retry the upload.`);
      return;
    }
    const added = await this.driver.allow(ev.rule);
    this.log.allow(ev.rule);
    // Mid-turn the note reaches Claude at its next step, so nothing waits for Send now.
    if (added) void this.prompts.queueNext(`I allowed ${ev.rule} for this chat. Retry it.`);
  }

  private reportFindings(input: unknown) {
    void saveFindings(this.cwd, this.reviewTarget ?? 'local', parseFindings(input)).then(
      (review) => this.emit({ type: 'findings', review }),
      (err) => this.system(`Could not save the review findings: ${errText(err)}`, true),
    );
  }

  sendPrompt(text: string, id: string = randomUUID(), voice = false) {
    if (this.archived) return this.unsent(ARCHIVED, id);
    if (this.state.session.readOnly) return this.unsent(READ_ONLY, id);
    this.pushEvent({ id, kind: 'user', text, at: Date.now(), ...(voice && { voice }) });
    this.enqueue(text, id);
  }

  private get building() {
    return Boolean(this.task || this.runs.buildFor(this.id));
  }

  // own: a brief of the build itself, not a message of yours.
  enqueue(text: string, id?: string, own = false) {
    const [, name, args = ''] = /^\/([\w-]+)(?:\s+(.*))?$/s.exec(text.trim()) ?? [];
    if (name === 'compact') return this.compact(args);
    if (name === 'clear' && this.clearByDriver()) return;
    const specReview = name === SPEC_REVIEW_COMMAND && /^\S+$/.test(args);
    const asPrompt =
      name === 'code-review' || name === SKETCH_COMMAND.name || name === DIAGRAM_COMMAND.name || specReview;
    if (name && !asPrompt && this.driver.command(name, args)) return;
    this.reviewTarget = reviewTarget(text) ?? this.reviewTarget;
    if (!name) this.driver.setLean?.(this.building);
    this.begin();
    if (name === 'code-review' && /^\d*$/.test(args)) this.driver.review(args ? Number(args) : 'local', id);
    else this.driver.send(this.promptFor(text, name, args, specReview, own), id);
  }

  private promptFor(text: string, name: string | undefined, args: string, specReview: boolean, own: boolean) {
    if (name === SKETCH_COMMAND.name) return promptOnDisk(this.cwd, sketchPrompt(args));
    if (name === DIAGRAM_COMMAND.name) return diagramPrompt(args);
    if (specReview) return promptOnDisk(this.cwd, specReviewPrompt(args));
    const brief = name || own ? null : this.build.designActs.message(text);
    // Your own words stay as typed; the phone's spec request is one of our prompts.
    const ours = own || brief || text.startsWith(SPEC_START);
    const sent = brief ?? text;
    return expandChatMentions(ours ? promptOnDisk(this.cwd, sent) : sent, this.transcriptPath);
  }

  private clearByDriver() {
    this.clearing = this.runs.buildFor(this.id)?.clearing ? 'build' : 'clear';
    if (!this.driver.clear) return false;
    this.begin();
    this.driver.clear();
    return true;
  }

  compact(instructions?: string) {
    this.begin();
    this.compaction.start(true);
    this.driver.compact(instructions);
  }

  private begin() {
    this.build.helpers.allowTurns();
    this.start();
    this.turn.start();
    this.failed = false;
    this.setSession({ running: true });
  }

  async rewind(id: string) {
    const list = await this.rewindPreview(id);
    if ('error' in list)
      return this.system(`Can’t go back: it can’t be seen right now which files change (${list.error})`);
    if (this.state.session.running) return this.system('Stop the agent before rewinding files');
    const r = await this.driver.rewind(id);
    if (!r.canRewind) return this.system(`Rewind failed: ${r.error ?? 'no checkpoint for that prompt'}`);
    const files = r.filesChanged ?? [];
    if (!files.length) return this.system('Went back to here · no files changed');
    this.system(`Rewound files to here · ${files.length} ${files.length === 1 ? 'file' : 'files'}`);
    for (const f of files) this.noteFile(path.relative(this.cwd, f), 'tool');
  }

  // What a rewind to before this prompt would change, for the confirm. A list the agent leaves out is an error: only an
  // empty one means that no files changed.
  async rewindPreview(id: string): Promise<RewindPreview> {
    const r = await this.driver.rewind(id, true).catch((e) => ({ canRewind: false, error: errText(e) }) as const);
    if (!r.canRewind) return { error: r.error ?? 'no checkpoint for that prompt' };
    if (!r.filesChanged) return { error: 'the agent gave no list' };
    return {
      files: r.filesChanged.map((f) => path.relative(this.cwd, f)),
      insertions: r.insertions ?? 0,
      deletions: r.deletions ?? 0,
      ...(r.note && { note: r.note }),
    };
  }

  // A new session holding this chat up to and with one reply, or the whole chat without one.
  forkAt(replyId: string | null, title = this.title ? `${this.title} (fork)` : undefined) {
    const { sessionId } = this.state.session;
    if (!sessionId) throw new Error('This chat has no saved conversation yet');
    if (!replyId) return this.driver.forkAt(sessionId, null, title);
    const reply = this.state.events.find((e) => e.id === replyId);
    if (reply?.kind !== 'assistant') throw new Error('That reply is not in this chat');
    return this.driver.forkAt(sessionId, reply, title);
  }

  interrupt() {
    return this.stopper.interrupt();
  }

  // Your Stop: a build pauses instead of sending its task again.
  stop() {
    this.build.pause();
    this.turn.stoppedByYou = this.state.session.running;
    return this.interrupt();
  }

  stopTask(toolUseId: string) {
    return this.stopper.task(toolUseId);
  }

  clearShells() {
    const shells = this.state.session.shells ?? [];
    if (shells.some((t) => t.endedAt)) this.setSession({ shells: shells.filter((t) => !t.endedAt) });
  }

  adopt(toolUseId: string) {
    this.log.adopt(toolUseId);
  }

  get queuedMessages() {
    return this.waiting.messages;
  }

  resumeStopped(stopped: Stopped) {
    if (this.build.designActs.isOpen) return;
    this.prompts.orQueue(resumePrompt(stopped));
  }

  restarted(why: string) {
    this.log.orphanRunning();
    if (this.crons.length) this.wakeups.restore(this.crons, why);
  }

  prompt(text: string, id?: string, voice?: boolean) {
    return this.prompts.prompt(text, id, voice);
  }

  retryLast() {
    return this.prompts.retryLast();
  }

  runControl(run: string, op: RunOp) {
    this.links.control(run, op);
  }

  steer(text: string, id?: string) {
    return this.prompts.steer(text, id);
  }

  startCompacting() {
    this.compaction.start();
  }

  compacted(pre: number, post: number | null | undefined) {
    this.compaction.done(pre, post);
  }

  compactFailed(error: string) {
    this.compaction.fail(error);
  }

  turnStarted(why?: string, byTask = false) {
    this.turn.started(why);
    if (byTask) this.build.helpers.woken();
  }

  turnOutput() {
    this.build.helpers.output();
  }

  limit(until: number) {
    return this.usage.note(until);
  }

  taken(id: string) {
    this.waiting.taken(id);
  }

  turnResult(r: TurnResult) {
    this.turn.result(r);
  }

  turnEnded() {
    this.turn.ended();
  }

  exited() {
    this.turn.exited();
  }
}
