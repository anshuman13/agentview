import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  APPROVE,
  BLOCKED,
  BUILD_CAP_PCT,
  BUILD_USAGE,
  FAILED,
  PAUSED_BY_YOU,
  REPEATED,
  STALLED,
  UNANSWERED_MINUTES,
  RETRYING,
  RETRY_MINUTES,
  WAITING_RESET,
  buildHelpers,
  burnRate,
  endsByItself,
  hhmm,
  notesPath,
  untilAt,
  type BuildArgs,
  type BuildUsage,
  type PauseRequest,
  type RetryWhy,
} from '../../../../../shared/build/build.js';
import {
  CHECKING,
  MAX_SENDS,
  UNANSWERED,
  helperLimit,
  continueBrief,
  moreBrief,
  nextStep,
  proofBrief,
  taskBrief,
  type BuildStep,
} from './briefs.js';
import { CHOOSE_PATH, LOOK_AT_BUILT, LOOK_AT_DESIGN, type DesignPath } from '../../../../../shared/build/design.js';
import { COMPARING, NO_DESIGN, recompareBrief, relistBrief } from './designBriefs.js';
import { checkBrief, endLine, recapBrief } from './recap.js';
import { withFixes } from '../fixes.js';
import { buildFlow } from '../../../../../shared/build/flow.js';
import type { ChatRun, LiveAgent, PendingRequest, RoundOutcome } from '../../../../../shared/protocol.js';
import { limitLabel } from '../../../../../shared/workspace/providers.js';
import {
  SPEC_DIRS,
  addTasks,
  finalCheck,
  skipFirstTask,
  specTasks,
  withDesign,
} from '../../../../../shared/build/specTasks.js';
import { onDisk } from '../../../workspace/mekk.js';
import { linkedParts, openTasks, taskPart } from '../../../../../shared/build/taskPart.js';
import { plural } from '../../../../../shared/util.js';
import { log } from '../../../log.js';
import { samplesSince } from '../../../usage/store.js';
import { after } from '../../wakeups.js';
import { ROUND_INSTRUCTION, STOPPED_BY_YOU, firstSentence } from '../runs.js';
import { answered, prove, startWork, unproven } from './proof.js';
import { uncommitted } from '../commits.js';
import { readCheck } from './finalCheck.js';
import { tidyHelpers } from './tidy.js';
import { BuildHelpers } from './helpers.js';
import { TaskSteps } from './taskSteps.js';
import { CompareStep } from './compare.js';
import { DesignStep } from './design.js';
import { DesignActs } from './designActs.js';
import type { AgentSession } from '../../session.js';

// The old build loop, for Codex and OpenRouter chats and for Claude builds from before the engine that are still open. This
// folder goes once those two providers run their builds on ../engine, and with it: the start_build and approve_build tools
// (agent/tools/build.ts), startBuildIn, buildApart, buildChat and approveBuilds (host/chats.ts), the `lean` option of
// Claude (agent/claude/options.ts), what only Compare and the design step use in ../design/designFiles.ts, and
// scripts/stub/buildRun.ts. The ended builds and their views in both apps stay.

// A spec run in one chat: each task in a fresh context (/clear, then a brief), until the list is done, the stop time, or the usage cap.
// A build starts no new task at this much of the 5-hour window.
const STOP_PCT = 95;
// The pauses Stop leaves as they are: nothing runs, and a button of their own goes on.
const YOUR_START = [APPROVE, PAUSED_BY_YOU, CHOOSE_PATH, LOOK_AT_DESIGN, LOOK_AT_BUILT];

// The steps whose turn goes again when you steered it.
const REDONE: ChatRun['phase'][] = ['task', 'check', 'compare'];
// The steps that look at what was built and change nothing.
const LOOKING: ChatRun['phase'][] = ['check', 'compare'];
const DOING_NOW = { task: '', more: '', check: CHECKING, compare: COMPARING };

export class BuildLoop {
  private waitTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private stalls = 0;
  // An interrupted task turn waits to be sent again.
  private redo = false;
  // Resumed during a turn that is not a step of the build, which goes on once that turn ends.
  private resumed = false;
  // next() is on its way.
  private goingOn = false;
  // The session the pending /clear was sent from.
  private clearFrom: string | null = null;
  // A step not started because a host restart is pending.
  private held: 'advance' | 'step' | null = null;

  // When the brief of the final check went out.
  private checkFrom = 0;
  // The replies of a task's turns so far; helpers make it take more than one.
  private replies = '';
  // Counts the reads of the task list, so a slow older one does not overwrite a newer count.
  private counts = 0;
  // The number of helpers the agent was last told.
  private allowed = 0;
  // The spec's time when it was last read; a changed step moves `specAt` too.
  private readAt: number | undefined;
  readonly helpers: BuildHelpers;
  readonly steps: TaskSteps;
  private readonly design: DesignStep;
  private readonly compare: CompareStep;
  readonly designActs: DesignActs;
  // The list of screens was asked for a second time.
  private relisted = false;
  // The result of Compare was asked for a second time.
  private recompared = false;

  constructor(private s: AgentSession) {
    this.helpers = new BuildHelpers(s, (text) => this.send(text));
    this.steps = new TaskSteps(s, (run, steps) => s.runs.update(run.id, { steps, specAt: Date.now() }));
    this.design = new DesignStep(s);
    this.compare = new CompareStep(s, this.design);
    this.designActs = new DesignActs(s, this.design, this.compare, {
      run: () => this.run,
      goOn: (run) => this.goOn(run),
      take: (run, picked) => this.takePath(run, picked),
      answered: (run) => this.answered(run),
      compared: (run) => this.answeredCompare(run),
      resume: () => this.control('resume'),
    });
  }

  private get run() {
    return this.s.runs.buildFor(this.s.id);
  }

  private abs(spec: string) {
    return onDisk(path.resolve(this.s.cwd, spec));
  }

  // The chat's newest build as lanes, also when it has ended; null before it has a spec.
  async flow(agents: LiveAgent[]) {
    const run = this.s.runs
      .list()
      .filter((r) => r.kind === 'build' && r.chatId === this.s.id && r.spec)
      .at(-1);
    if (!run?.spec) return null;
    return buildFlow(await readFile(this.abs(run.spec), 'utf8'), run, agents, this.s.state.pending.length > 0);
  }

  // After a tool ran: tells clients when it changed the spec, such as a task's step, or a design.
  async specChanged() {
    const run = this.run;
    if (run?.phase === 'design' && run.state === 'running') this.design.touched(run);
    if (!run?.spec) return;
    const at = (await stat(this.abs(run.spec)).catch(() => null))?.mtimeMs;
    if (!at || at === (this.readAt ?? run.specAt)) return;
    this.readAt = at;
    this.s.runs.update(run.id, { specAt: at });
    // The count starts with the tasks, so a spec still being written or designed shows none.
    if (run.progress) await this.open(run);
  }

  start(text: string, args: BuildArgs | 'usage', id: string = randomUUID()) {
    const s = this.s;
    s.pushEvent({ id, kind: 'user', text, at: Date.now() });
    if (args === 'usage') return s.system(BUILD_USAGE);
    const existing = this.run;
    if (!args.spec && !args.request) return this.change(args);
    if (s.state.session.running) return s.system('Wait for this turn to end, then start the build');
    // Build all on the spec a run is waiting on approves it.
    if (existing && args.spec && existing.spec === args.spec && existing.why === APPROVE) return this.resume();
    if (existing) return s.system('This chat already has a build run; stop it first');
    if (s.driver.capabilities.builds === false) return s.system('Builds are unavailable in this chat', true);
    if (!s.driver.buildBlocked) return this.launch(args);
    void s.driver.buildBlocked().then((why) => {
      if (why) s.system(`Build not started: ${why}`, true);
      else if (this.run) s.system('This chat already has a build run; stop it first');
      else this.launch(args);
    });
  }

  private launch(args: BuildArgs) {
    const s = this.s;
    const until = args.until ? untilAt(args.until) : null;
    const what = args.spec ?? args.request;
    s.runs.start({
      kind: 'build',
      sessionId: s.state.session.sessionId ?? '',
      chatId: s.id,
      cwd: s.cwd,
      title: `Build: ${firstSentence(args.spec ? path.basename(args.spec, '.md') : args.request, 70)}`,
      what,
      provider: s.state.session.provider,
      spec: args.spec ?? undefined,
      until,
      auto: args.auto,
      setHelpers: args.helpers,
      phase: args.spec ? 'task' : 'spec',
    });
    s.system(`Build started${args.auto ? ', no approval' : ''}${until ? `, keeps going until ${hhmm(until)}` : ''}`);
    const run = this.run;
    if (!run) return;
    if (args.spec) void this.startSpec(run, args.spec);
    else this.send(this.design.specPrompt(run));
  }

  private async startSpec(run: ChatRun, spec: string) {
    this.design.fromSpec(run, await this.specText(spec));
    return this.advance(null);
  }

  private change({ until: at, helpers }: BuildArgs) {
    const s = this.s;
    const existing = this.run;
    if (!existing) return s.system(BUILD_USAGE);
    if (helpers !== undefined) {
      s.runs.update(existing.id, { setHelpers: helpers });
      s.system(`The build's next tasks may use ${plural(helpers, 'helper')}`);
      this.tellLimit(existing);
    }
    if (!at) return;
    const until = untilAt(at);
    s.runs.update(existing.id, { until });
    s.system(`Build keeps going until ${hhmm(until)}`);
  }

  async record(outcome: RoundOutcome, failed: boolean, interrupted = false, passing?: string, reply = '') {
    this.helpers.reset();
    const run = this.run;
    if (!run) return;
    const { runs } = this.s;
    runs.update(run.id, { sessionId: this.s.state.session.sessionId ?? run.sessionId });
    const cut = failed || interrupted;
    if (this.drawn(run, cut)) return;
    // What ends in a build you paused is the turn you stopped or an answer to you, never a step.
    if (run.why === PAUSED_BY_YOU) return;
    if (this.resumed) return this.next();
    if (run.clearing) return this.cleared(run);
    if (run.phase === 'recap') return this.recapped(run, failed, passing);
    if (this.stopped) return this.retryStall(run);
    this.stalls = 0;
    if (!cut && LOOKING.includes(run.phase)) {
      if (await this.looked(run)) return;
      // What it found is saved, so the turn itself never waits for you.
      outcome = 'done';
    }
    if (run.state === 'running' && this.mustWait(run, failed, passing)) return;
    return this.afterTurn(run, outcome, failed, interrupted, reply);
  }

  // After a turn of the final check or Compare. True when the build does not go on from it yet.
  private async looked(run: ChatRun) {
    if (run.phase === 'compare') return this.compared(run);
    return Boolean(run.spec) && !(await this.checked(run, run.spec ?? ''));
  }

  // Puts back the designs a turn may not change, and takes in what a turn of the design step drew. Read before a message
  // that waited behind the turn goes out. True when the versions wait for you now.
  private drawn(run: ChatRun, cut: boolean) {
    const waits = this.resumed || run.clearing || this.stopped || this.s.usage.reset;
    const drew = run.phase === 'design' && run.state === 'running' && !cut && !waits;
    // A stalled turn goes on in the same context, so its files stay as it left them.
    if (!this.stopped || run.phase !== 'design') this.design.guard(run, drew);
    if (!drew) return false;
    this.stalls = 0;
    this.design.drawn(run);
    if (run.auto) return false;
    // You approved the last screen while it ran.
    if (this.design.isDone(run)) this.next();
    else this.lookAtDesign(run);
    return true;
  }

  // A recap cut off by a lost connection or a limit goes again; any other end of its turn ends the run.
  private recapped(run: ChatRun, failed: boolean, passing?: string) {
    if ((failed || this.s.usage.reset) && this.mustWait(run, failed, passing)) return;
    void tidyHelpers(this.s, run);
    return this.s.runs.end(run.id, run.why || 'done');
  }

  private mustWait(run: ChatRun, failed: boolean, passing?: string) {
    const limit = this.s.usage.reset;
    const reset = limit ?? (this.helpers.running() ? null : this.nearLimit());
    // A cut-off try is told so in its next brief; a turn that went well starts the retries over.
    const cut: RetryWhy | null = limit ? 'limit' : failed ? 'failed' : null;
    this.s.runs.update(run.id, cut ? { retry: cut } : { retry: undefined, retries: 0 });
    if (reset) this.waitForReset(run, reset);
    else if (failed && passing && this.canRetry(run)) this.waitToRetry(run, passing);
    else return false;
    return true;
  }

  private async afterTurn(run: ChatRun, outcome: RoundOutcome, failed: boolean, interrupted: boolean, reply: string) {
    const { runs } = this.s;
    // A task turn you steered goes again, once any message the steer sent has had its turn.
    if (interrupted && run.state === 'running' && REDONE.includes(run.phase) && !run.pausing) this.redo = true;
    if (this.redo && run.state === 'running') return this.again(run);
    this.redo = false;
    const asked = outcome === 'blocked' || outcome === 'question';
    if (run.phase === 'spec' || run.phase === 'design')
      return this.planned(run, { asked: asked && !run.auto, failed, interrupted });
    // A message from you answers a blocked task or a failed turn, and the run goes on.
    if (run.state === 'paused' && (run.why === BLOCKED || run.why === FAILED))
      runs.update(run.id, { state: 'running', why: '' });
    if (run.state !== 'running') return;
    if (run.phase === 'more') await this.countIdle(run);
    return this.advance({ asked, failed, reply });
  }

  // A turn before the tasks.
  private planned(run: ChatRun, turn: { asked: boolean; failed: boolean; interrupted: boolean }) {
    // A message you sent into the turn has the next one, and that one counts.
    if (turn.interrupted && run.state === 'running') return this.next();
    if (run.phase === 'spec') return this.specTurn(run, turn.failed, turn.asked);
    if (run.state !== 'running') return;
    return turn.failed ? this.s.runs.update(run.id, { state: 'paused', why: FAILED }) : this.proceed(run);
  }

  // Searches for more tasks that found none, in a row; one whose helpers still run has not ended.
  private async countIdle(run: ChatRun) {
    if (this.helpers.running()) return;
    this.s.runs.update(run.id, { idle: (await this.open(run)) > 0 ? 0 : (run.idle ?? 0) + 1 });
  }

  private cleared(run: ChatRun) {
    // A turn that ended before the /clear ran (a helper reporting back) is not the clear: the run keeps waiting for it.
    if (this.clearFrom && this.s.state.session.sessionId === this.clearFrom) return;
    this.clearFrom = null;
    this.s.runs.update(run.id, { clearing: false });
    return this.sendStep(run);
  }

  // A step the stall watch stopped is retried once in the same context; a second stall waits for you.
  private retryStall(run: ChatRun) {
    this.stopped = false;
    if (this.stalls > 1) return this.s.runs.update(run.id, { state: 'paused', why: STALLED, retry: 'stall' });
    return this.send(continueBrief('stall'));
  }

  private canRetry(run: ChatRun) {
    return run.phase !== 'spec' && !run.pausing && (run.retries ?? 0) < RETRY_MINUTES.length;
  }

  // A lost connection or a busy provider often passes: the task goes again after a wait, which a restart keeps.
  private waitToRetry(run: ChatRun, reason: string) {
    const retries = run.retries ?? 0;
    const nextAt = Date.now() + RETRY_MINUTES[retries] * 60_000;
    this.redo = false;
    // The chat shows the wait instead of Failed.
    this.s.failed = false;
    this.s.runs.update(run.id, {
      state: 'paused',
      why: `${RETRYING} at ${hhmm(nextAt)}, ${reason}`,
      nextAt,
      retries: retries + 1,
    });
    return this.armWait();
  }

  // The reset time when the 5-hour window is at STOP_PCT or more, so the next task starts in a fresh window.
  private nearLimit() {
    const five = this.s.state.session.usage?.fiveHour;
    return five?.resetsAt && five.pct >= STOP_PCT && five.resetsAt > Date.now() ? five.resetsAt : null;
  }

  private waitForReset(run: ChatRun, reset: number) {
    this.s.runs.update(run.id, {
      state: 'paused',
      why: `${WAITING_RESET} at ${hhmm(reset)}`,
      nextAt: reset + 60_000,
      pausing: false,
    });
    return this.armWait();
  }

  control(op: 'pause' | 'resume' | 'stop') {
    const run = this.run;
    if (!run) return;
    const { runs } = this.s;
    if (op === 'stop') {
      runs.end(run.id, STOPPED_BY_YOU);
      this.helpers.pause();
      if (this.s.state.session.running) void this.s.interrupt();
    } else if (op === 'pause') {
      if (!this.inTask) return void this.pause();
      runs.update(run.id, { pausing: true, why: 'Pausing after this task' });
      this.tellLimit(run);
    } else this.resume();
  }

  // Why the build may start nothing more, or null.
  private stopWhy(run: ChatRun, usage: BuildUsage | null) {
    if (run.pausing) return 'The user pauses the build after what runs now';
    if (this.nearLimit() || this.weekFull() || (usage?.helpers && !buildHelpers(usage)))
      return 'The usage limit is close';
    return run.until && Date.now() >= run.until ? 'The stop time is reached' : null;
  }

  // The agent starts the next helper by itself, so it is told when it may not, or may use another number.
  private tellLimit(run: ChatRun) {
    if (!this.helpers.waiting || this.s.state.session.running || run.phase !== 'task') return;
    const usage = this.usage(run);
    const stop = this.stopWhy(run, usage);
    // Without a number of yours it stays what the brief said, since the projection moves all the time.
    const n = stop ? 0 : usage?.helpers === undefined ? this.allowed : buildHelpers(usage);
    if (n === this.allowed) return;
    this.allowed = n;
    this.send(helperLimit(n, stop ?? "The build's number of helpers changed"));
  }

  // A turn runs, or the task is open for its helpers.
  private get inTask() {
    return this.s.state.session.running || this.helpers.waiting;
  }

  // Pauses at once, whatever the build does or waits for. True when that changed anything.
  pause() {
    const run = this.run;
    if (!run || (run.state === 'paused' && YOUR_START.includes(run.why))) return false;
    const { runs, state, waiting } = this.s;
    const cut = state.session.running && !run.clearing;
    this.stopped = this.redo = this.resumed = false;
    this.stalls = 0;
    this.clearFrom = null;
    runs.update(run.id, {
      state: 'paused',
      why: PAUSED_BY_YOU,
      nextAt: null,
      pausing: false,
      clearing: false,
      ...(cut && { retry: 'stopped' }),
    });
    this.armWait();
    this.helpers.pause();
    // What waited for the reset would start a turn then; a running turn's Stop holds the queue itself.
    if (!state.session.running) waiting.hold();
    return true;
  }

  // A typed request to pause (parsePause). The agent reads it only when it says more than that.
  async askedToPause(text: string, { after, more }: PauseRequest, id: string = randomUUID(), voice = false) {
    const s = this.s;
    if (!more) s.pushEvent({ id, kind: 'user', text, at: Date.now(), ...(voice && { voice }) });
    if (after && this.inTask && this.run?.state === 'running') {
      this.control('pause');
      if (more) return s.queueNext(text, id, voice);
      return s.system('The build pauses after this task');
    }
    const paused = this.pause();
    void s.interrupt();
    if (more) return s.prompt(text, id, voice);
    s.system(paused ? 'Build paused. Resume starts the open task again' : 'The build is already waiting for you');
  }

  stalled() {
    if (this.run?.state !== 'running') return;
    // Their end wakes the chat, which goes on without them.
    if (this.helpers.waiting && !this.s.state.session.running) return this.helpers.stop();
    if (!this.s.state.session.running) return;
    this.stopped = true;
    this.stalls++;
    void this.s.interrupt();
    // You did not stop it, so what you queued goes after the retry.
    this.s.waiting.follow();
  }

  exited() {
    const run = this.run;
    if (run?.state !== 'running') return;
    if (this.resumed) return this.next();
    this.stalls++;
    if (this.stalls > 1) return this.s.runs.update(run.id, { state: 'paused', why: FAILED, retry: 'exit' });
    this.s.waiting.follow();
    this.send(continueBrief('exit'));
  }

  kick() {
    const run = this.run;
    if (run?.state === 'running' && !this.s.state.session.running) {
      if (!run.clearing) this.s.runs.update(run.id, { retry: 'restart' });
      if (run.clearing) void this.sendStep(run);
      else this.proceed(run);
    }
    this.armWait();
  }

  release() {
    const held = this.held;
    this.held = null;
    const run = this.run;
    if (!held || run?.state !== 'running' || this.s.state.session.running) return;
    if (held === 'step') void this.sendStep(run);
    else this.proceed(run);
  }

  private armWait() {
    const run = this.run;
    if (this.waitTimer) clearTimeout(this.waitTimer);
    this.waitTimer = null;
    if (!run?.nextAt || run.state !== 'paused' || !endsByItself(run.why)) return;
    this.waitTimer = after(run.nextAt, () => {
      this.waitTimer = null;
      const now = this.run;
      if (now?.state !== 'paused' || !endsByItself(now.why)) return;
      if (now.why.startsWith(WAITING_RESET)) this.resume();
      else this.goOn(now);
    });
  }

  private resume() {
    const run = this.run;
    if (!run) return;
    if (run.why === CHOOSE_PATH) {
      if (run.design?.path) this.takePath(run, run.design.path);
      else this.s.system('Choose first whether this build starts with a design');
      return;
    }
    if (run.why === LOOK_AT_DESIGN && !this.design.isDrawing(run))
      return this.s.system('The build waits for you to approve the design, or to say what to change');
    if (run.why === LOOK_AT_BUILT && this.compare.waits(run))
      return this.s.system('The build waits for your answer to each built screen: Looks right or Send back');
    this.s.runs.update(run.id, { retries: 0, ...(run.sent && { sent: { ...run.sent, times: 0 } }) });
    this.goOn(run);
  }

  private goOn(run: ChatRun) {
    const { running } = this.s.state.session;
    this.resumed = running && run.state === 'paused';
    this.helpers.allowTurns();
    this.s.runs.update(run.id, {
      state: 'running',
      why: '',
      pausing: false,
      nextAt: null,
      ...(run.phase === 'spec' && run.spec && { phase: 'task' }),
    });
    if (!running) this.proceed(run);
  }

  private proceed(run: ChatRun) {
    if (run.phase !== 'spec' && run.phase !== 'design') return void this.advance(null);
    if (run.pausing) return this.s.runs.update(run.id, { state: 'paused', why: PAUSED_BY_YOU, pausing: false });
    if (this.s.runs.holdSteps) {
      this.held = 'advance';
      return;
    }
    if (run.phase === 'spec') return this.askSpec(run);
    if (this.design.isDone(run)) return this.askSpec(run);
    if (this.design.isDrawing(run)) return this.draw(run);
    if (!run.auto) return this.lookAtDesign(run);
    if (this.design.round(run)) return this.draw(run);
    return this.askSpec(run);
  }

  private askSpec(run: ChatRun) {
    this.design.dropDone(run);
    this.s.runs.update(run.id, { phase: 'spec' });
    this.s.waiting.follow();
    this.send(this.design.specPrompt(run));
  }

  private draw(run: ChatRun) {
    this.s.waiting.follow();
    // A message of yours that waited goes first, with what this turn would have drawn.
    this.send(this.design.brief(run), () => !this.design.isTaken);
  }

  private lookAtDesign(run: ChatRun) {
    this.s.runs.update(run.id, { state: 'paused', why: LOOK_AT_DESIGN, nextAt: null, pausing: false });
  }

  private startDesign(run: ChatRun) {
    const draws = this.design.begin(run);
    this.s.runs.update(run.id, { phase: 'design', spec: undefined });
    if (!draws) return this.lookAtDesign(run);
    // A build that did not wait is still in the turn before it.
    if (run.state === 'running') this.proceed(run);
    else this.goOn(run);
  }

  // Your choice on the card, or its picked path.
  private takePath(run: ChatRun, picked: DesignPath) {
    if (picked === 'design') return this.startDesign(run);
    this.design.leave(run, picked);
    this.s.runs.update(run.id, { phase: 'spec' });
    if (run.spec) this.s.runs.update(run.id, { state: 'paused', why: APPROVE });
    else this.goOn(run);
  }

  // A message of yours in the design step: its turn is a step of the build.
  private answered(run: ChatRun) {
    this.resumed = false;
    this.s.runs.update(run.id, { state: 'running', why: '', nextAt: null, pausing: false });
    this.armWait();
  }

  // A compact of some agents ends without a result, so nothing was recorded.
  idle() {
    setImmediate(() => {
      if (this.resumed) this.next();
    });
  }

  // After the turn has ended, and after a message of yours that has the next one.
  private next() {
    // Two turns that end together go on once: the brief of the first is not a running turn yet.
    if (this.goingOn) return;
    this.goingOn = true;
    setImmediate(() => {
      this.goingOn = false;
      const run = this.run;
      if (run?.state !== 'running' || this.s.state.session.running) return;
      this.resumed = false;
      this.proceed(run);
    });
  }

  // The first turn lists the screens and, when none needs a design, writes the spec too.
  private specTurn(run: ChatRun, failed: boolean, asked: boolean) {
    if (run.state === 'paused' && run.why === CHOOSE_PATH) return this.design.reread(run);
    if (run.design) return this.specWritten(run, failed, asked);
    const got = this.design.decide(run, failed || asked || !this.relisted);
    if ('ask' in got) {
      if (failed) return this.s.runs.update(run.id, { state: 'paused', why: FAILED });
      if (asked) return this.s.runs.update(run.id, { state: 'paused', why: BLOCKED });
      this.relisted = true;
      return this.send(relistBrief(got.ask));
    }
    this.relisted = false;
    const { path: picked } = got;
    if (picked && picked !== 'design') this.s.system(NO_DESIGN[picked]);
    else if (!run.auto) return this.s.runs.update(run.id, { state: 'paused', why: CHOOSE_PATH });
    else if (picked) return this.startDesign(run);
    return this.specWritten(run, failed, asked);
  }

  private noSpec(run: ChatRun, failed: boolean, asked: boolean) {
    // A failed or stopped spec turn waits for your next message, which writes the spec.
    if (failed || asked) return this.s.runs.update(run.id, { state: 'paused', why: failed ? FAILED : BLOCKED });
    // The turn stopped after the list.
    if (run.design && !this.design.specFrom(run)) return this.askSpec(run);
    if (run.design?.path === 'design') return this.s.runs.update(run.id, { state: 'paused', why: FAILED });
    return this.s.runs.end(run.id, 'no spec was written', true);
  }

  // Adds the "Design:" line the agent left out. True when the spec changes a screen nobody designed.
  private async checkDesign(run: ChatRun, spec: string) {
    const text = await this.specText(spec);
    const dir = this.design.specDir(run);
    const whole = dir ? withDesign(text, dir) : text;
    if (whole !== text) await writeFile(this.abs(spec), whole);
    return Boolean(run.design) && this.design.undesigned(run, text);
  }

  private async specWritten(run: ChatRun, failed: boolean, asked: boolean) {
    const spec = await this.newestSpec(this.design.specFrom(run) ?? run.startedAt);
    if (run.why === PAUSED_BY_YOU) return;
    if (!spec) return this.noSpec(run, failed, asked);
    const undesigned = await this.checkDesign(run, spec);
    // You paused or stopped it while the spec was read.
    if (run.why === PAUSED_BY_YOU || this.run?.id !== run.id) return;
    this.s.runs.update(run.id, { spec });
    if (undesigned && !run.auto) return this.s.runs.update(run.id, { state: 'paused', why: CHOOSE_PATH });
    if (undesigned) return this.startDesign(run);
    if (!run.auto) return this.s.runs.update(run.id, { state: 'paused', why: APPROVE });
    this.s.runs.update(run.id, { phase: 'task' });
    return this.advance(null);
  }

  // Nobody is there to answer in an unattended build, so a request it leaves open is refused and the run goes on.
  unanswered(req: PendingRequest) {
    const run = this.run;
    if (!run?.auto || run.state !== 'running') return null;
    const what = req.kind === 'question' ? (req.questions[0]?.question ?? 'A question') : req.title;
    const { task } = run;
    const at = Date.now();
    this.s.runs.update(run.id, { unanswered: [...(run.unanswered ?? []), { what, at, ...(task && { task }) }] });
    this.s.system(`Refused, nobody answered for ${UNANSWERED_MINUTES} minutes: ${what}`);
    return UNANSWERED;
  }

  // Saves what the tasks ticked since the last brief have to show. True when the agent was asked for what is missing.
  private async asksProof(run: ChatRun, spec: string, reply: string) {
    const ticked = unproven(run, await readFile(this.abs(spec), 'utf8').catch(() => ''));
    if (!ticked.length || !run.work) return false;
    const { cwd, runs } = this.s;
    const { work } = run;
    const proofs = await prove(cwd, work.head, ticked, reply);
    const left = ticked.filter((t) => !proofs.some((p) => p.task === t.text));
    if (left.length && work.asked) proofs.push(...(await answered(cwd, left, reply)));
    runs.update(run.id, { proofs: [...(run.proofs ?? []), ...proofs] });
    if (!left.length || work.asked) return false;
    // You stopped, paused or messaged the build meanwhile: its next step asks.
    if (this.run?.state !== 'running' || this.s.state.session.running) return true;
    runs.update(run.id, { work: { ...work, asked: true } });
    this.send(proofBrief(left));
    return true;
  }

  private async advance(turn: { asked: boolean; failed: boolean; reply: string } | null) {
    const run = this.run;
    if (!run?.spec) return;
    const open = await this.open(run);
    // The turn that failed is told at once; any other leaves the task open while helpers run.
    if (!turn?.failed && run.state === 'running' && this.helpers.hold()) {
      this.replies += `${turn?.reply ?? ''}\n`;
      return this.tellLimit(run);
    }
    const step = nextStep({
      pausing: Boolean(run.pausing),
      asked: turn?.asked ?? false,
      failed: turn?.failed ?? false,
      auto: Boolean(run.auto),
      open,
      until: run.until ?? null,
      idle: run.idle ?? 0,
      weekPct: this.s.state.session.usage?.week?.pct ?? null,
      now: Date.now(),
    });
    if (step.kind !== 'pause' && (await this.asksProof(run, run.spec, this.replies + (turn?.reply ?? '')))) return;
    return this.go(run, run.spec, step);
  }

  private async go(run: ChatRun, spec: string, step: BuildStep) {
    const { runs } = this.s;
    // You paused it while the files were read.
    if (run.state !== 'running') return;
    if (step.kind === 'pause') return runs.update(run.id, { state: 'paused', why: step.why, pausing: false });
    if (runs.holdSteps) {
      this.held = 'advance';
      return;
    }
    if (step.kind === 'recap') return this.finish(run, spec, step.why);
    return this.fresh(run, step.kind);
  }

  // Each task, each search for more, the final check and Compare start from a fresh context.
  private fresh(run: ChatRun, phase: keyof typeof DOING_NOW) {
    this.s.runs.update(run.id, { phase, clearing: true, why: DOING_NOW[phase] });
    this.clearFrom = this.s.state.session.sessionId;
    void tidyHelpers(this.s, run);
    this.s.enqueue('/clear');
  }

  private weekFull() {
    return (this.s.state.session.usage?.week?.pct ?? 0) >= BUILD_CAP_PCT;
  }

  private specText(spec: string) {
    return readFile(this.abs(spec), 'utf8').catch(() => '');
  }

  // Once per run, and the command once more after the tasks it led to.
  private needsCheck(run: ChatRun, text: string) {
    const { command, skip } = finalCheck(text);
    if (skip || this.weekFull()) return false;
    return !run.check || Boolean(run.check.fixes && !run.check.again && command);
  }

  private async finish(run: ChatRun, spec: string, why: string) {
    const text = await this.specText(spec);
    const files = await uncommitted(this.s.cwd);
    // You stopped, paused or messaged the build meanwhile.
    if (this.run?.state !== 'running' || this.s.state.session.running) return;
    if (this.needsCheck(run, text)) return this.fresh(run, 'check');
    if (this.compare.due(run, text).length) {
      if (!this.weekFull()) return this.fresh(run, 'compare');
      this.compare.giveUp(run, 'No picture was taken, because the weekly usage limit is close');
    }
    if (this.compare.waits(run)) return this.lookAtBuilt(run);
    if (run.check?.stale && finalCheck(text).command && !this.weekFull()) return this.fresh(run, 'check');
    const { proofs, unanswered, check, startedAt } = run;
    const unseen = this.design.unseen(run);
    const built = this.compare.left(run);
    const end = { proofs, unanswered, check, startedAt, why, uncommitted: files, unseen, built, now: Date.now() };
    this.s.runs.update(run.id, { phase: 'recap', why: endLine(text, end) });
    this.send(recapBrief(spec, text, end));
  }

  // Saves what the final check gave and adds its tasks to the spec. False while its command still runs.
  // A paused build or one at its usage limit reads nothing: the check goes again.
  private async checked(run: ChatRun, spec: string) {
    if (run.state !== 'running' || this.s.usage.reset) return true;
    const text = await this.specText(spec);
    const { command } = finalCheck(text);
    const read = readCheck(this.s, this.checkFrom, command);
    if (!read) return false;
    if (run.check) {
      this.s.runs.update(run.id, {
        phase: 'task',
        check: { ...run.check, result: read.result, again: true, stale: undefined },
      });
      return true;
    }
    this.compare.found(run, read.screens, text);
    const { check, tasks } = withFixes(read.result, read.findings, command);
    const late = this.tooLate(run);
    if (tasks.length && !late) await writeFile(this.abs(spec), addTasks(text, tasks));
    const kept = late ? { result: read.result, findings: read.findings, fixes: 0 } : check;
    this.s.runs.update(run.id, { phase: 'task', check: kept });
    return true;
  }

  // Past the stop time or the weekly cap nobody would do the tasks a check asks for, so they stay findings.
  private tooLate(run: ChatRun) {
    return this.weekFull() || Boolean(run.until && Date.now() >= run.until);
  }

  // After a turn of Compare. True when the build does not go on by itself: it waits for you or asks the agent again.
  private compared(run: ChatRun) {
    // Helpers still take pictures, or the turn goes again.
    if (run.state !== 'running' || this.s.usage.reset || this.helpers.running()) return false;
    const problem = this.compare.read(run);
    if (problem && !this.recompared) {
      this.recompared = true;
      this.send(recompareBrief(run.design?.slug ?? '', problem));
      return true;
    }
    this.compare.giveUp(run, 'The comparison gave no result for this screen');
    if (this.compare.waits(run)) {
      this.lookAtBuilt(run);
      return true;
    }
    if (run.auto && !this.tooLate(run) && this.compare.sendOnce(run)) this.buildAgain(run);
    return false;
  }

  private lookAtBuilt(run: ChatRun) {
    this.s.runs.update(run.id, { phase: 'compare', state: 'paused', why: LOOK_AT_BUILT, nextAt: null, pausing: false });
  }

  private answeredCompare(run: ChatRun) {
    this.buildAgain(run);
    this.goOn(run);
  }

  // Makes a task of each screen that goes back. At once, so a second answer meets a build that already goes on.
  private buildAgain(run: ChatRun) {
    if (!run.spec) return;
    const file = this.abs(run.spec);
    const text = readFileSync(file, 'utf8');
    const tasks = this.compare.tasks(run, text);
    if (!tasks.length) return;
    writeFileSync(file, addTasks(text, tasks));
    this.compare.started(run);
    this.s.runs.update(run.id, {
      phase: 'task',
      // You asked for this work, so a stop time that has passed does not end the build before it.
      ...(run.until && Date.now() >= run.until && { until: null }),
      ...(run.check && { check: { ...run.check, stale: true } }),
    });
  }

  private again(run: ChatRun) {
    setImmediate(() => {
      if (this.s.state.session.running || this.run?.id !== run.id) return;
      this.redo = false;
      void this.sendStep(run, true);
    });
  }

  private async sendStep(run: ChatRun, again = false) {
    if (!run.spec || run.state !== 'running') return;
    if (this.s.runs.holdSteps) {
      this.held = 'step';
      return;
    }
    const { retry } = run;
    // What waits in the queue goes after a retry, not before it.
    if (retry) this.s.waiting.follow();
    this.s.runs.update(run.id, { retry: undefined });
    if (run.phase === 'more') return this.send(moreBrief(run.spec, run.until ?? Date.now()));
    if (run.phase === 'compare') {
      this.recompared = false;
      return this.send(this.compare.brief(run, await this.specText(run.spec)));
    }
    if (run.phase === 'check') {
      const { command } = finalCheck(await this.specText(run.spec));
      this.checkFrom = Date.now();
      return this.send(checkBrief(run.spec, command, run.base, Boolean(run.check), this.compare.names(run)));
    }
    return this.sendTask(run, run.spec, again, retry);
  }

  private async sendTask(run: ChatRun, spec: string, again: boolean, retry?: RetryWhy) {
    this.replies = '';
    const file = this.abs(spec);
    const text = await readFile(file, 'utf8').catch(() => '');
    const tasks = specTasks(text);
    const n = tasks.filter((t) => t.done).length + 1;
    // Counted by the task's text: a task set aside as [~] leaves the list, so the next one has the same number.
    const task = tasks.find((t) => !t.done)?.text ?? '';
    const before = run.sent?.task === task ? run.sent : null;
    // A try that was cut off does not count as one that left the task undone.
    const times = (before?.times ?? 0) + (before && (again || retry) ? 0 : 1);
    this.s.runs.update(run.id, { sent: { task, times } });
    if (times > MAX_SENDS) {
      if (!run.auto || !task) return this.s.runs.update(run.id, { state: 'paused', why: REPEATED });
      // Nobody answers an unattended run: the task is set aside and the run goes on.
      await writeFile(file, skipFirstTask(await readFile(file, 'utf8'), `skipped: sent ${MAX_SENDS} times, not done`));
      this.s.runs.update(run.id, { sent: undefined });
      return this.advance(null);
    }
    const work = await startWork(this.s.cwd, run, text, task, Boolean(before));
    const usage = this.usage(run);
    this.allowed = buildHelpers(usage);
    this.s.runs.update(run.id, { helpers: this.allowed, ...work });
    const why: RetryWhy | undefined = before && !again ? (retry ?? 'unfinished') : undefined;
    const own = await this.writeParts(run, spec, text);
    this.send(taskBrief(spec, n, tasks.length, Boolean(run.auto), usage, Date.now(), why, own));
  }

  // What this task and the other open ones need from the spec and the notes, in <slug>.tasks/<place>.md.
  private async writeParts(run: ChatRun, spec: string, text: string) {
    const open = openTasks(text);
    if (!open.length) return undefined;
    const file = this.abs(spec);
    const notes = { path: notesPath(spec), text: await this.specText(notesPath(spec)) };
    const parts: { path: string; text: string }[] = [];
    this.compare.addNamed(run, text);
    const screens = this.design.screens(run, text);
    const before = this.compare.before(run);
    for (const rel of linkedParts(text)) {
      const found = await readFile(path.join(path.dirname(file), rel), 'utf8').catch(() => '');
      if (found) parts.push({ path: path.join(path.dirname(spec), rel), text: found });
    }
    const dir = file.replace(/\.\w+$/, '.tasks');
    try {
      await mkdir(dir, { recursive: true });
      for (const { n } of open)
        await writeFile(path.join(dir, `${n}.md`), taskPart({ path: spec, text }, notes, parts, n, screens, before));
    } catch (err) {
      log('build', 'task parts', err);
      return undefined;
    }
    return { parts: dir, place: open[0].n, open };
  }

  private usage(run: ChatRun): BuildUsage | null {
    const { usage, account, capabilities, provider = 'claude' } = this.s.state.session;
    if (!usage?.fiveHour) return null;
    const label = limitLabel(provider, account);
    if (!capabilities?.subagents)
      return {
        pct: usage.fiveHour.pct,
        resetsAt: usage.fiveHour.resetsAt,
        perAgent: null,
        weekPct: usage.week?.pct ?? null,
        solo: true,
        label,
      };
    const now = Date.now();
    // A usage database error must not stall the run.
    let rate: number | null = null;
    try {
      rate = burnRate(samplesSince(provider === 'claude' ? account : provider, now - 15 * 60_000));
    } catch (err) {
      log('build', 'usage', err);
    }
    const perAgent = rate === null ? null : rate / (1 + (run.helpers ?? 0));
    return {
      pct: usage.fiveHour.pct,
      resetsAt: usage.fiveHour.resetsAt,
      perAgent,
      weekPct: usage.week?.pct ?? null,
      label,
      helpers: run.setHelpers,
    };
  }

  private send(text: string, still = () => true) {
    const id = randomUUID();
    // After the turn has ended, so the brief is a new turn.
    setImmediate(() => {
      // You paused it meanwhile.
      if (this.run?.state !== 'running' || !still()) return;
      this.s.pushEvent({ id, kind: 'user', text, at: Date.now() });
      this.s.enqueue(`${text}\n\n${ROUND_INSTRUCTION}`, id, true);
    });
  }

  private async open(run: ChatRun) {
    const count = ++this.counts;
    const text = run.spec ? await readFile(this.abs(run.spec), 'utf8').catch(() => '') : '';
    const tasks = specTasks(text);
    const done = tasks.filter((t) => t.done).length;
    if (count === this.counts)
      this.s.runs.update(run.id, {
        progress: `${done} of ${tasks.length}`,
        task: tasks.find((t) => !t.done)?.text ?? '',
      });
    return tasks.length - done;
  }

  // The spec the spec turn wrote: the newest file changed since the run started, in .mekk/specs first and
  // then in the older folders.
  private async newestSpec(since: number) {
    for (const rel of SPEC_DIRS) {
      const dir = path.join(this.s.cwd, rel);
      const names = (await readdir(dir).catch(() => [] as string[])).filter(
        (n) => n.endsWith('.md') && !n.endsWith('.notes.md'),
      );
      const files = await Promise.all(
        names.map(async (n) => ({ n, t: (await stat(path.join(dir, n)).catch(() => null))?.mtimeMs ?? 0 })),
      );
      const best = files.filter((f) => f.t >= since - 1000).sort((a, b) => b.t - a.t)[0];
      if (best) return `${rel}/${best.n}`;
    }
    return null;
  }
}
