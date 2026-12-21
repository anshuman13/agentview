import { randomUUID } from 'node:crypto';
import { expandChatMentions } from './chatMentions.js';
import type { UserEvent } from './messageQueue.js';
import type { AgentSession } from './session.js';

// Added to the prompt of a scheduled coding job, which no one watches.
export const UNATTENDED_INSTRUCTION =
  'No one is watching this chat. Work only in this worktree, leave your changes uncommitted, and do not push or open a pull request. End with one line saying what changed, or "Nothing to do".';

export class Prompts {
  // Prompts wait for the connector check in turn, so two quick messages keep their order.
  private gate: Promise<unknown> = Promise.resolve();

  constructor(private s: AgentSession) {}

  // A client resends a message it got no echo for; the id tells a repeat from a new message.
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
    if (state.session.running) return waiting.queue(text, id, voice);
    this.gate = this.gate.then(() => this.s.mcp.pickUpConnectors());
    await this.gate;
    if (this.known(id)) return;
    if (this.s.state.session.running) return waiting.queue(text, id, voice);
    this.s.sendPrompt(text, id, voice);
  }

  async retryLast() {
    const last = this.s.state.events.filter((e): e is UserEvent => e.kind === 'user').at(-1);
    if (!last?.text.trim() || last.text.trim().startsWith('/') || this.s.state.session.running)
      throw new Error('Nothing to retry');
    return this.prompt(last.text);
  }

  // The composer's Enter while the agent works: it reads the message at its next step and keeps going.
  async queueNext(text: string, id: string = randomUUID(), voice = false) {
    if (this.known(id)) return;
    const { running, compacting } = this.s.state.session;
    if (
      this.s.driver.capabilities.steering === false ||
      !running ||
      compacting ||
      text.trim().startsWith('/') ||
      !this.s.driver.attached
    )
      return this.prompt(text, id, voice);
    this.s.waiting.holdMidTurn(text, id, voice);
    this.s.driver.send(expandChatMentions(text, this.s.transcriptPath), id, 'next');
  }

  // Stops the current step so a waiting message runs now.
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
    this.s.turn.sendingNow = id;
    await stopper.stop();
  }

  async steer(text: string, id: string = randomUUID(), voice = false) {
    const { state, waiting, approvals, turn, driver } = this.s;
    if (this.known(id)) return;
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
