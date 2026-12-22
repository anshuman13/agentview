import type { ChatEvent } from '../../../shared/protocol.js';
import { endsByItself } from '../../../shared/build/build.js';
import type { AgentSession } from './session.js';
import { after } from './wakeups.js';

export type UserEvent = Extract<ChatEvent, { kind: 'user' }>;

// The provider's own clock can lag the reset time it reports.
const RESET_MARGIN = 60_000;

// The messages that stay after Stop, a failed turn or a usage limit. `followed` once you sent something newer: that
// goes first, and these follow after a turn that ends well. With `until` they go by themselves at the reset.
type Hold = { ids: Set<string>; until: number | null; followed: boolean };

export class MessageQueue {
  // Waiting behind a turn; sent when it ends.
  queued: UserEvent[] = [];
  // Sent to Claude mid-turn, shown as waiting until Claude reaches its next step.
  pending: UserEvent[] = [];
  private held: Hold | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private s: AgentSession) {}

  get messages() {
    const unread = this.pending.filter((e) => !this.s.driver.read?.(e.id));
    return this.inOrder([...this.queued, ...unread]).map(({ id, text }) => ({ id, text }));
  }

  private inOrder(list: UserEvent[]) {
    const at = new Map(this.s.state.events.map((e, i) => [e.id, i]));
    return list.sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0));
  }

  close() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  hold(until: number | null = null) {
    this.setHold(this.queued.length ? { ids: new Set(this.queued.map((e) => e.id)), until, followed: false } : null);
  }

  get until() {
    return this.held?.until ?? null;
  }

  follow() {
    if (this.held) this.held.followed = true;
  }

  // A turn ended well, so the messages held behind a newer one may go, once every newer one has gone.
  turnWentWell() {
    if (this.held?.followed && !this.fresh()) this.setHold(null);
  }

  private fresh() {
    return this.queued.find((e) => !this.held?.ids.has(e.id));
  }

  private setHold(held: Hold | null) {
    this.close();
    this.held = held;
    if (held?.until) this.timer = after(held.until + RESET_MARGIN, () => this.resetReached());
    const now = held && { until: held.until };
    const before = this.s.state.session.queueHeld ?? null;
    if (now?.until !== before?.until || !now !== !before) this.s.setSession({ queueHeld: now });
  }

  private resetReached() {
    this.setHold(null);
    const build = this.s.runs.buildFor(this.s.id);
    // A build that waits for a time of its own starts its own turn, and these go after it.
    const building = build?.state === 'running' || endsByItself(build?.why ?? '');
    if (!this.s.closed && !this.s.state.session.running && !building) this.dequeue();
  }

  // The messages a restart or crash left waiting, shown again without sending any.
  restore(messages: { id: string; text: string }[], until: number | null) {
    for (const { id, text } of messages) if (!this.s.log.get(id)) this.queue(text, id);
    this.hold(until);
  }

  takeQueued(id: string) {
    const held = this.queued.find((e) => e.id === id);
    if (!held) return undefined;
    this.queued = this.queued.filter((e) => e !== held);
    if (this.held && !this.queued.some((e) => this.held?.ids.has(e.id))) this.setHold(null);
    return held;
  }

  hasPending(id: string) {
    return this.pending.some((e) => e.id === id);
  }

  takePending() {
    return this.pending.splice(0);
  }

  // Takes back what the agent was handed; what it already read stays in the chat. True when any came back.
  requeuePending() {
    const back: UserEvent[] = [];
    for (const ev of this.takePending()) {
      delete ev.midTurn;
      ev.removable = true;
      if (this.s.driver.read?.(ev.id)) ev.queued = false;
      else back.push(ev);
      this.s.emit({ type: 'event', event: ev });
    }
    this.queued = this.inOrder([...this.queued, ...back]);
    return back.length > 0;
  }

  queue(text: string, id: string, voice = false) {
    this.add(this.queued, text, id, voice);
  }

  holdMidTurn(text: string, id: string, voice = false) {
    this.add(this.pending, text, id, voice, true);
  }

  private add(list: UserEvent[], text: string, id: string, voice: boolean, midTurn = false) {
    const ev: UserEvent = {
      id,
      kind: 'user',
      text,
      at: Date.now(),
      queued: true,
      ...(voice && { voice }),
      ...(midTurn && { midTurn }),
      ...((!midTurn || this.s.driver.takeBack) && { removable: true }),
    };
    list.push(ev);
    this.s.pushEvent(ev);
  }

  release() {
    for (const ev of this.takePending()) this.show(ev);
  }

  // The agent read this message.
  taken(id: string) {
    const ev = this.takeHanded(id);
    if (ev) this.show(ev);
  }

  // A step ended, where the agent reads what it was handed. A driver that can take messages back says itself which it read.
  stepEnded() {
    if (!this.s.driver.takeBack) this.release();
  }

  private takeHanded(id: string) {
    const ev = this.pending.find((e) => e.id === id);
    if (ev) this.pending = this.pending.filter((e) => e !== ev);
    return ev;
  }

  private show(ev: UserEvent) {
    ev.queued = false;
    this.s.emit({ type: 'event', event: ev });
  }

  // Takes a waiting message out of the chat. One the agent read by then stays and says so; true when it is gone.
  async remove(id: string) {
    let back = Boolean(this.takeQueued(id));
    if (!back && this.hasPending(id)) {
      if (!this.s.driver.takeBack) return false;
      const taken = await this.s.driver.takeBack(id);
      // A Stop or a crash meanwhile moved it to the held ones.
      back = Boolean(this.takeQueued(id)) || taken;
    }
    this.takeHanded(id);
    if (back) this.s.log.remove((e) => e.id === id);
    else {
      const ev = this.s.log.get(id);
      if (ev?.kind === 'user') this.show(Object.assign(ev, { alreadyRead: true }));
    }
    return back;
  }

  // Sends the next message: a held one only when nothing holds it any more, `first` before the others.
  dequeue(first?: string) {
    const ev = this.queued.find((e) => e.id === first) ?? this.fresh();
    if (!ev) return false;
    this.queued = this.queued.filter((e) => e !== ev);
    ev.queued = false;
    ev.at = Date.now();
    this.s.log.moveToEnd([ev, ...this.queued]);
    this.s.enqueue(ev.text, ev.id);
    return true;
  }
}
