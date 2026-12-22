import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  APPROVE,
  BLOCKED,
  BUILD_CAP_PCT,
  BUILD_USAGE,
  CHECKING,
  FAILED,
  MAX_SENDS,
  PAUSED_BY_YOU,
  REPEATED,
  STALLED,
  UNANSWERED,
  UNANSWERED_MINUTES,
  RETRYING,
  RETRY_MINUTES,
  WAITING_RESET,
  buildHelpers,
  helperLimit,
  buildSpecPrompt,
  burnRate,
  continueBrief,
  endsByItself,
  hhmm,
  moreBrief,
  nextStep,
  notesPath,
  proofBrief,
  taskBrief,
  untilAt,
  type BuildArgs,
  type BuildStep,
  type BuildUsage,
  type PauseRequest,
  type RetryWhy,
} from '../../../../shared/build/build.js';
import { checkBrief, endLine, recapBrief, withFixes } from '../../../../shared/build/recap.js';
import { buildFlow } from '../../../../shared/build/flow.js';
import type { ChatRun, LiveAgent, PendingRequest, RoundOutcome } from '../../../../shared/protocol.js';
import { limitLabel } from '../../../../shared/workspace/providers.js';
import { SPEC_DIRS, addTasks, finalCheck, skipFirstTask, specTasks } from '../../../../shared/build/specTasks.js';
import { linkedParts, openTasks, taskPart } from '../../../../shared/build/taskPart.js';
import { plural } from '../../../../shared/util.js';
import { log } from '../../log.js';
import { samplesSince } from '../../usage/store.js';
import { after } from '../wakeups.js';
import { ROUND_INSTRUCTION, STOPPED_BY_YOU, firstSentence } from './runs.js';
import { answered, prove, startWork, uncommitted, unproven } from './proof.js';
import { readCheck } from './finalCheck.js';
import { tidyHelpers } from './tidy.js';
import { BuildHelpers } from './helpers.js';
import type { AgentSession } from '../session.js';

// A spec run in one chat: each task in a fresh context (/clear, then a brief), until the list is done, the stop time, or the usage cap.
// A build starts no new task at this much of the 5-hour window.
const STOP_PCT = 95;

export class BuildLoop {
  private waitTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private stalls = 0;
  // An interrupted task turn waits to be sent again.
  private redo = false;
  // Resumed during a turn that is not a step of the build, which goes on once that turn ends.
  private resumed = false;
  // The session the pending /clear was sent from.
  private clearFrom: string | null = null;
  // A step not started because a host restart is pending.
  private held: 'advance' | 'step' | null = null;

  // When the brief of the final check went out.
  private checkFrom = 0;
  // The replies of a task's turns so far; helpers make it take more than one.
  private replies = '';
  // The number of helpers the agent was last told.
  private allowed = 0;
  readonly helpers: BuildHelpers;

  constructor(private s: AgentSession) {
    this.helpers = new BuildHelpers(s, (text) => this.send(text));
  }

  private get run() {
    return this.s.runs.buildFor(this.s.id);
  }

  private abs(spec: string) {
    return path.resolve(this.s.cwd, spec);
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

  // After a tool ran: tells clients when it changed the spec, such as a task's step.
  async specChanged() {
    const run = this.run;
    if (!run?.spec) return;
    const at = (await stat(this.abs(run.spec)).catch(() => null))?.mtimeMs;
    if (at && at !== run.specAt) this.s.runs.update(run.id, { specAt: at });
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
    if (args.spec) void this.advance(null);
    else this.send(buildSpecPrompt(args.request));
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
    // What ends in a build you paused is the turn you stopped or an answer to you, never a step.
    if (run.state === 'paused' && run.why === PAUSED_BY_YOU) return;
    if (this.resumed) return this.next();
    if (run.clearing) return this.cleared(run);
    if (run.phase === 'recap') return this.recapped(run, failed, passing);
    if (this.stopped) return this.retryStall(run);
    this.stalls = 0;
    if (run.phase === 'check' && run.spec && !failed && !interrupted) {
      if (!(await this.checked(run, run.spec))) return;
      // What it found is saved, so the check itself never waits for you.
      outcome = 'done';
    }
    if (run.state === 'running' && this.mustWait(run, failed, passing)) return;
    return this.afterTurn(run, outcome, failed, interrupted, reply);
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
    if (interrupted && run.state === 'running' && (run.phase === 'task' || run.phase === 'check') && !run.pausing)
      this.redo = true;
    if (this.redo && run.state === 'running') return this.again(run);
    this.redo = false;
    if (run.phase === 'spec') return this.specWritten(run, failed);
    // A message from you answers a blocked task or a failed turn, and the run goes on.
    if (run.state === 'paused' && (run.why === BLOCKED || run.why === FAILED))
      runs.update(run.id, { state: 'running', why: '' });
    if (run.state !== 'running') return;
    if (run.phase === 'more') await this.countIdle(run);
    return this.advance({ asked: outcome === 'blocked' || outcome === 'question', failed, reply });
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
    // A spec that waits for Build all has not started, and its own button starts it.
    if (!run || (run.state === 'paused' && (run.why === APPROVE || run.why === PAUSED_BY_YOU))) return false;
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
      void (run.clearing ? this.sendStep(run) : this.advance(null));
    }
    this.armWait();
  }

  release() {
    const held = this.held;
    this.held = null;
    const run = this.run;
    if (!held || run?.state !== 'running' || this.s.state.session.running) return;
    void (held === 'step' ? this.sendStep(run) : this.advance(null));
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
    if (run.phase !== 'spec') return void this.advance(null);
    // Stopped before the spec was written.
    this.s.waiting.follow();
    this.send(buildSpecPrompt(run.what));
  }

  // After the turn has ended, and after a message of yours that has the next one.
  private next() {
    setImmediate(() => {
      const run = this.run;
      if (run?.state !== 'running' || this.s.state.session.running) return;
      this.resumed = false;
      this.proceed(run);
    });
  }

  private async specWritten(run: ChatRun, failed: boolean) {
    const spec = await this.newestSpec(run.startedAt);
    if (run.why === PAUSED_BY_YOU) return;
    // A failed or stopped spec turn waits for your next message, which writes the spec.
    if (!spec && failed) return this.s.runs.update(run.id, { state: 'paused', why: FAILED });
    if (!spec) return this.s.runs.end(run.id, 'no spec was written');
    this.s.runs.update(run.id, { spec });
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

  // Each task, each search for more and the final check start from a fresh context.
  private fresh(run: ChatRun, phase: 'task' | 'more' | 'check') {
    this.s.runs.update(run.id, { phase, clearing: true, why: phase === 'check' ? CHECKING : '' });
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
    const { proofs, unanswered, check, startedAt } = run;
    const end = { proofs, unanswered, check, startedAt, why, uncommitted: files, now: Date.now() };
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
      this.s.runs.update(run.id, { phase: 'task', check: { ...run.check, result: read.result, again: true } });
      return true;
    }
    const { check, tasks } = withFixes(read.result, read.findings, command);
    // Past the stop time or the weekly cap nobody would do them, so they stay findings.
    const late = this.weekFull() || (run.until && Date.now() >= run.until);
    if (tasks.length && !late) await writeFile(this.abs(spec), addTasks(text, tasks));
    const kept = late ? { ...read, fixes: 0 } : check;
    this.s.runs.update(run.id, { phase: 'task', check: kept });
    return true;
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
    if (run.phase === 'check') {
      const { command } = finalCheck(await this.specText(run.spec));
      this.checkFrom = Date.now();
      return this.send(checkBrief(run.spec, command, run.base, Boolean(run.check)));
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
    const own = await this.writeParts(spec, text);
    this.send(taskBrief(spec, n, tasks.length, Boolean(run.auto), usage, Date.now(), why, own));
  }

  // What this task and the other open ones need from the spec and the notes, in <slug>.tasks/<place>.md.
  private async writeParts(spec: string, text: string) {
    const open = openTasks(text);
    if (!open.length) return undefined;
    const file = this.abs(spec);
    const notes = { path: notesPath(spec), text: await this.specText(notesPath(spec)) };
    const parts: { path: string; text: string }[] = [];
    for (const rel of linkedParts(text)) {
      const found = await readFile(path.join(path.dirname(file), rel), 'utf8').catch(() => '');
      if (found) parts.push({ path: path.join(path.dirname(spec), rel), text: found });
    }
    const dir = file.replace(/\.\w+$/, '.tasks');
    try {
      await mkdir(dir, { recursive: true });
      for (const { n } of open)
        await writeFile(path.join(dir, `${n}.md`), taskPart({ path: spec, text }, notes, parts, n));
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

  private send(text: string) {
    const id = randomUUID();
    // After the turn has ended, so the brief is a new turn.
    setImmediate(() => {
      // You paused it meanwhile.
      if (this.run?.state !== 'running') return;
      this.s.pushEvent({ id, kind: 'user', text, at: Date.now() });
      this.s.enqueue(`${text}\n\n${ROUND_INSTRUCTION}`, id);
    });
  }

  private async open(run: ChatRun) {
    const text = run.spec ? await readFile(this.abs(run.spec), 'utf8').catch(() => '') : '';
    const tasks = specTasks(text);
    const done = tasks.filter((t) => t.done).length;
    this.s.runs.update(run.id, {
      progress: `${done} of ${tasks.length}`,
      task: tasks.find((t) => !t.done)?.text ?? '',
    });
    return tasks.length - done;
  }

  // The spec the spec turn wrote: the newest file changed since the run started, in .agentview/specs first and
  // then in the older .claude/specs.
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
