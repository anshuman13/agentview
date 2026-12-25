import { randomUUID } from 'node:crypto';
import { expandChatMentions } from './chatMentions.js';
import type { UserEvent } from './messageQueue.js';
import type { AgentSession } from './session.js';

// Added to the prompt of a scheduled coding job, which no one watches.
export const UNATTENDED_INSTRUCTION =
  'No one is watching this chat. Work only in this worktree, leave your changes uncommitted, and do not push or open a pull request. End with one line saying what changed, or "Nothing to do".';

export class Prompts {
  constructor(private s: AgentSession) {}

  private known(id: string) {
    return this.s.log.get(id) !== undefined;
  }

  orQueue(text: string) {
    if (this.s.state.session.running) this.s.waiting.queue(text, randomUUID());
    else this.s.sendPrompt(text);
  }

  async prompt(text: string, id: string = randomUUID(), voice = false) {
    const { state, waiting } = this.s;
    if (this.known(id)) return;
    waiting.follow();
    if (state.session.running) return waiting.queue(text, id, voice);
    this.s.sendPrompt(text, id, voice);
  }

  async retryLast() {
    const last = this.s.state.events.filter((e): e is UserEvent => e.kind === 'user' && !e.queued).at(-1);
    if (!last?.text.trim() || last.text.trim().startsWith('/') || this.s.state.session.running)
      throw new Error('Nothing to retry');
    return this.prompt(last.text);
  }

  // Whether a message can join the turn that runs, read at its next step.
  joins(text: string) {
    const { running, compacting, stopping } = this.s.state.session;
    return (
      this.s.driver.capabilities.steering !== false &&
      running &&
      !compacting &&
      !stopping &&
      !this.s.build.designActs.isOpen &&
      !text.trim().startsWith('/') &&
      this.s.driver.attached
    );
  }

  hand(text: string, id: string) {
    this.s.driver.send(expandChatMentions(text, this.s.transcriptPath), id, 'next');
  }

  async queueNext(text: string, id: string = randomUUID(), voice = false) {
    if (this.known(id)) return;
    if (!this.joins(text)) return this.prompt(text, id, voice);
    this.s.waiting.follow();
    this.s.waiting.holdMidTurn(text, id, voice);
    this.hand(text, id);
  }

  async sendNow(id: string) {
    const { waiting, log, stopper, state } = this.s;
    const held = waiting.takeQueued(id);
    if (held) {
      log.remove((e) => e === held);
      return this.steer(held.text, undefined, held.voice);
    }
    if (!waiting.hasPending(id) || state.session.stopping) return;
    // Claude already has it, and stopping now would end the turn that answers it.
    if (this.s.driver.read?.(id)) return waiting.release();
    if (this.s.driver.takeBack) return this.takeAndSteer(id);
    this.s.turn.sendingNow = id;
    await stopper.stop();
  }

  // Claude starts a turn by itself for a message it still holds when it is stopped, so it is taken back first.
  private async takeAndSteer(id: string) {
    const ev = this.s.log.get(id);
    if (ev?.kind !== 'user') return;
    try {
      if (await this.s.waiting.remove(id)) await this.steer(ev.text, undefined, ev.voice);
    } catch (err) {
      this.s.system(`Not sent now: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async steer(text: string, id: string = randomUUID(), voice = false) {
    const { state, waiting, approvals, turn, driver } = this.s;
    if (this.known(id)) return;
    waiting.follow();
    if (state.session.compacting || (state.session.running && driver.capabilities.steering === false))
      return waiting.queue(text, id, voice);
    const running = state.session.running;
    // Codex takes the message into the running turn, so nothing needs stopping.
    if (running && driver.joinsTurn) return this.queueNext(text, id, voice);
    const ev: UserEvent = { id, kind: 'user', text, at: Date.now(), stopping: running, ...(voice && { voice }) };
    this.s.pushEvent(ev);
    if (running) {
      waiting.release();
      approvals.denyAll('The user sent a new message instead of answering.');
      turn.start();
      await driver.interrupt().catch(() => undefined);
      turn.finish();
      ev.stopping = false;
      this.s.emit({ type: 'event', event: ev });
    }
    this.s.enqueue(text, id);
  }
}
