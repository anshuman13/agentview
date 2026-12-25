import { randomUUID } from 'node:crypto';
import type { TurnTokens } from '../../../shared/usage/prices.js';
import { limitLabel, providerLabel } from '../../../shared/workspace/providers.js';
import { clock } from '../../../shared/util.js';
import type { TaskLink, TurnResult } from '../agent/types.js';
import type { UserEvent } from './messageQueue.js';
import type { AgentSession } from './session.js';
import { saveStop } from './stops.js';

const failureOf = (failed: boolean, r: TurnResult) =>
  failed ? { failed: r.text || 'The last turn failed', passing: r.passing } : undefined;

export class Turn {
  count = 0;
  lastResult = '';
  lastError = false;
  tokens: TurnTokens | undefined;
  // Why the last turn failed, for the build's engine.
  private failure: { failed: string; passing?: string } | undefined;
  // A message sent mid-turn missed the turn's last step, so the CLI starts a turn for it.
  private expectTurn = false;
  private interrupted = false;
  // The waiting message Send now stopped the turn for, until that turn's result arrives.
  sendingNow: string | undefined;
  // You pressed Stop in the running turn.
  stoppedByYou = false;

  constructor(private s: AgentSession) {}

  start() {
    this.stoppedByYou = false;
    this.count++;
  }

  finish() {
    this.count = Math.max(0, this.count - 1);
  }

  drop(inputs: number) {
    this.count = Math.max(0, this.count - inputs);
    return this.count === 0;
  }

  started(why?: string) {
    const s = this.s;
    s.wakeups.woke();
    this.start();
    s.setSession({ running: true });
    if (this.expectTurn && !why) {
      this.expectTurn = false;
      return;
    }
    s.setStatus(why ?? 'Woke up for a scheduled or background task');
    const cron = !why && s.crons.length === 1 ? s.crons[0] : null;
    s.system(why ?? (cron ? `Woke up: ${cron.prompt.slice(0, 100)}` : 'Woke up on its own'));
  }

  result(r: TurnResult) {
    const s = this.s;
    // Stop, a steer or Send now ended this turn on purpose: an error is the stop itself, and a message Send now cancelled is sent again.
    const sentNow = this.sendingNow;
    const byYou = this.endedByStop(r);
    this.sendingNow = undefined;
    const stopped = (Boolean(sentNow) || Boolean(r.interrupted)) && !r.ok;
    if (stopped) r = { ...r, isError: false, ok: true, text: '', interrupted: true };
    const cancelled = stopped ? s.waiting.pending.find((e) => e.id === sentNow) : undefined;
    if (cancelled) s.waiting.pending = s.waiting.pending.filter((e) => e !== cancelled);
    // After a failure they are taken back instead, in ended().
    if (s.waiting.pending.length && !s.usage.reset && r.ok && !r.isError) this.releaseHeld();
    this.lastResult = r.ok ? r.text : '';
    this.lastError = !r.ok || Boolean(r.isError);
    s.failed = this.lastError;
    this.failure = failureOf(this.lastError, r);
    this.interrupted = Boolean(r.interrupted);
    this.tokens = r.tokens;
    const at = r.at ?? Date.now();
    if (byYou) saveStop(s.state.session.sessionId, { id: r.id, at });
    s.pushEvent({
      id: r.id,
      kind: 'result',
      ...(r.costUsd !== undefined && { costUsd: r.costUsd }),
      text: r.text,
      ...(r.tokens && { tokens: r.tokens }),
      isError: r.isError,
      at,
      model: s.state.session.model,
      ...(byYou && { stopped: true }),
    });
    s.links.record(r);
    if (cancelled) this.resend(cancelled);
    this.ended();
  }

  // Codex ends a stopped turn without an error and does not say it was interrupted.
  private endedByStop(r: TurnResult) {
    if (!this.stoppedByYou || !this.s.state.session.stopping || this.sendingNow || r.ok) return false;
    return Boolean(r.interrupted) || !r.isError;
  }

  // The stop ended the turn with the waiting message in it unanswered, so it goes again as the next prompt, below the stopped turn.
  private resend(ev: UserEvent) {
    const s = this.s;
    ev.queued = false;
    delete ev.midTurn;
    ev.at = Date.now();
    s.log.moveToEnd([ev]);
    s.enqueue(ev.text, ev.id);
  }

  private releaseHeld() {
    this.expectTurn = true;
    this.s.waiting.release();
  }

  ended() {
    const s = this.s;
    s.review.finish();
    this.finish();
    const stopped = this.count === 0 && s.state.session.stopping;
    const idle = this.count === 0 && !s.state.session.stopping;
    if (idle && s.usage.failOver()) {
      s.waiting.requeuePending();
      s.usage.clear();
      s.setSession({ compacting: false });
      return;
    }
    const failed = this.lastError || s.usage.reset !== null;
    const tookBack = this.settleWaiting(idle, failed);
    const compact = idle && this.compactOrDequeue(failed);
    s.setSession({ running: this.count > 0 || compact, compacting: false, stopping: false });
    if (tookBack) this.cancelHanded();
    if (compact) s.compact();
    else if (stopped) {
      // Messages typed while the stop was in flight go on in a fresh turn.
      s.waiting.dequeue();
    } else if (idle && s.usage.reset) this.limitReached(s.usage.reset);
    const end = this.takeEnd();
    // A turn that ends without a result (a local command) must not read the last one's.
    s.usage.clear();
    this.lastResult = '';
    this.lastError = false;
    this.interrupted = false;
    this.tokens = undefined;
    if (idle) s.build.idle();
    if (idle && !s.state.session.running) this.rests();
    this.tellTask(end);
  }

  private rests() {
    const { state, plans } = this.s;
    if (!state.pending.length) this.s.onIdle?.();
    plans.turnEnded();
  }

  private takeEnd() {
    const end = { ...this.failure, limit: this.s.usage.reset ?? undefined };
    this.failure = undefined;
    return end;
  }

  private tellTask(end: Parameters<TaskLink['turnEnded']>[0]) {
    if (this.count === 0 && !this.s.state.session.running) this.s.task?.turnEnded(end);
  }

  // Nothing waiting goes into a failed turn. True when the agent had been handed some of it.
  private settleWaiting(idle: boolean, failed: boolean) {
    const { waiting, usage } = this.s;
    if (!idle) {
      if (failed && waiting.pending.length) this.releaseHeld();
      return false;
    }
    if (failed) {
      const tookBack = waiting.requeuePending();
      waiting.hold(usage.reset ?? waiting.until);
      return tookBack;
    }
    if (!this.interrupted) waiting.turnWentWell();
    return false;
  }

  private limitReached(reset: number) {
    const { provider, account } = this.s.driver;
    this.s.system(`${limitLabel(provider, account)} usage limit reached, resets at ${clock(reset)}`, false, reset);
  }

  // The agent still has the messages taken back after a failure and would start a turn for them.
  private cancelHanded() {
    const { driver } = this.s;
    driver.dropInput();
    this.expectTurn = true;
    void driver
      .interrupt(true)
      .catch(() => undefined)
      .finally(() => (this.expectTurn = false));
  }

  // True when the context is compacted first; the waiting messages go after that.
  private compactOrDequeue(failed: boolean) {
    const { context, contextWindow } = this.s.state.session;
    if (!failed && this.s.compaction.due(context ?? 0, contextWindow)) return true;
    this.s.waiting.dequeue();
    return false;
  }

  // The process of a turn you stopped ended before the turn did, so no result comes.
  private endedWithProcess() {
    const stop = { id: randomUUID(), at: Date.now() };
    saveStop(this.s.state.session.sessionId, stop);
    this.s.pushEvent({ ...stop, kind: 'result', text: '', isError: false, stopped: true });
  }

  exited() {
    const s = this.s;
    const midTurn = s.state.session.running;
    const sendingNow = this.sendingNow;
    this.sendingNow = undefined;
    const crashed = midTurn && !s.state.session.stopping;
    if (midTurn && !crashed && this.stoppedByYou && !sendingNow) this.endedWithProcess();
    s.review.finish();
    s.waiting.requeuePending();
    if (crashed) s.waiting.hold();
    this.expectTurn = false;
    this.count = 0;
    s.setSession({ running: false, stopping: false, compacting: false });
    s.approvals.denyAll(`${providerLabel(s.driver.provider)} exited before this was answered.`);
    // Closing the chat also ends the CLI; a job run stays open so its review or a reopened chat can take it back.
    const job = s.closed ? undefined : s.runs.jobFor(s.id);
    if (job && job.review !== 'pending') {
      s.runs.addRound(job.id, {
        n: 1,
        outcome: 'failed',
        line: `${providerLabel(s.driver.provider)} exited`,
        sessionId: s.state.session.sessionId ?? undefined,
      });
      s.runs.end(job.id, 'exited', true);
    }
    // After a crash the messages wait for you; one sent while a stop was in flight starts a fresh CLI.
    s.waiting.dequeue(sendingNow);
    s.log.orphanRunning();
    if (midTurn && !s.closed) s.build.exited();
    s.task?.exited();
  }
}
