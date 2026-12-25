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

// A message you removed, for Undo, with the hold it was under.
type Removed = { ev: UserEvent; hold: Hold | null };

export class MessageQueue {
  // Waiting behind a turn; sent when it ends.
  queued: UserEvent[] = [];
  // Sent to Claude mid-turn, shown as waiting until Claude reaches its next step.
  pending: UserEvent[] = [];
  private held: Hold | null = null;
  private timer: NodeJS.Timeout | null = null;
  // The order the messages were written in, so one that comes back finds its place.
  private place = new Map<string, number>();
  private removed = new Map<string, Removed>();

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
    this.place.set(id, this.place.size);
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

  // Takes a waiting message back from the queue or the agent. False when it was read.
  private async withdraw(id: string) {
    let back = Boolean(this.takeQueued(id));
    if (!back && this.hasPending(id) && this.s.driver.takeBack) {
      const taken = await this.s.driver.takeBack(id);
      // A Stop or a crash meanwhile moved it to the held ones.
      back = Boolean(this.takeQueued(id)) || taken;
    }
    this.takeHanded(id);
    return back;
  }

  private readMeanwhile(id: string) {
    const ev = this.s.log.get(id);
    if (ev?.kind === 'user') this.show(Object.assign(ev, { alreadyRead: true }));
  }

  // A message the agent was handed and can't give back only waits to be read.
  private fixed(id: string) {
    return this.hasPending(id) && !this.s.driver.takeBack;
  }

  // Takes a waiting message out of the chat. One the agent read by then stays and says so; true when it is gone.
  async remove(id: string) {
    return (await this.removeAll([id])) === 1;
  }

  // The same for several, shown as one change. Returns how many are gone.
  async removeAll(ids: string[]) {
    const { held } = this;
    const gone = new Set<string>();
    const take = async (id: string) => {
      const ev = this.s.log.get(id);
      if (ev?.kind !== 'user' || this.fixed(id)) return;
      if (!(await this.withdraw(id))) return this.readMeanwhile(id);
      gone.add(id);
      this.removed.set(id, { ev, hold: held?.ids.has(id) ? held : null });
    };
    const done = await Promise.allSettled(ids.map(take));
    if (gone.size) this.s.log.remove((e) => gone.has(e.id));
    for (const d of done) if (d.status === 'rejected') throw d.reason;
    return gone.size;
  }

  // Undo of a removal: they wait again, each where it was. In a chat that rests they wait for Send now.
  async bringBack(ids: string[]) {
    const back = ids.flatMap((id) => this.removed.get(id) ?? []);
    if (!back.length) throw new Error('These messages can no longer be brought back');
    for (const { ev } of back) this.removed.delete(ev.id);
    const events = back.map((r) => Object.assign(r.ev, { queued: true, removable: true }));
    this.s.log.putBefore(events, (e, ev) => this.waits(e.id) && this.placeOf(e) > this.placeOf(ev));
    this.queued = this.inOrder([...this.queued, ...events]);
    const { running } = this.s.state.session;
    if (!running) for (const ev of events) delete ev.midTurn;
    const hold = back.find((r) => r.hold)?.hold;
    const holding = running ? back.filter((r) => r.hold) : back;
    if (holding.length)
      this.setHold({
        ids: new Set([...(this.held?.ids ?? []), ...holding.map((r) => r.ev.id)]),
        until: this.held?.until ?? hold?.until ?? null,
        followed: this.held?.followed ?? running,
      });
    await this.handAgain(back.filter((r) => !r.hold && r.ev.midTurn).map((r) => r.ev));
  }

  // Writes a waiting message anew where it stands. False when the agent read the old one meanwhile, which says so.
  async change(id: string, text: string) {
    if (!text.trim()) throw new Error('The message is empty');
    if (this.fixed(id)) throw new Error('The agent already has this message');
    const ev = this.queued.find((e) => e.id === id) ?? this.pending.find((e) => e.id === id);
    if (!ev || !(await this.recall(ev))) {
      this.takeHanded(id);
      this.readMeanwhile(id);
      return false;
    }
    ev.text = text;
    this.s.emit({ type: 'event', event: ev });
    await this.handAgain([ev]);
    return true;
  }

  private waits(id: string) {
    return this.hasPending(id) || this.queued.some((e) => e.id === id);
  }

  private placeOf(ev: { id: string }) {
    return this.place.get(ev.id) ?? 0;
  }

  // Moves a message from the agent back to the queue, where a Stop or the end of the turn finds it.
  private async recall(ev: UserEvent) {
    if (this.hasPending(ev.id)) {
      const taken = await this.s.driver.takeBack?.(ev.id);
      if (taken && this.takeHanded(ev.id)) this.queued = this.inOrder([...this.queued, ev]);
    }
    return this.queued.includes(ev);
  }

  // Hands messages of the running turn to the agent, which reads them in the order it gets them. So the ones after the
  // first are taken back and handed again too. What can't join the turn stays in the queue.
  private async handAgain(events: UserEvent[]) {
    events = events.filter((e) => e.midTurn);
    if (!events.length) return;
    const from = Math.min(...events.map((e) => this.placeOf(e)));
    const later = this.pending.filter((e) => this.placeOf(e) > from);
    const recalled = await Promise.all(later.map((e) => this.recall(e).catch(() => false)));
    const all = [...events, ...later.filter((_, i) => recalled[i])];
    for (const ev of this.inOrder(all)) {
      if (!this.queued.includes(ev) || this.held?.ids.has(ev.id)) continue;
      if (!this.s.prompts.joins(ev.text)) {
        delete ev.midTurn;
        this.s.emit({ type: 'event', event: ev });
        continue;
      }
      this.queued = this.queued.filter((e) => e !== ev);
      this.pending.push(ev);
      this.s.prompts.hand(ev.text, ev.id);
    }
  }

  // Sends the next message: a held one only when nothing holds it any more, `first` before the others.
  dequeue(first?: string) {
    const ev = this.queued.find((e) => e.id === first) ?? this.fresh();
    if (!ev) return false;
    this.queued = this.queued.filter((e) => e !== ev);
    ev.queued = false;
    delete ev.midTurn;
    ev.at = Date.now();
    this.s.log.moveToEnd([ev, ...this.queued]);
    this.s.enqueue(ev.text, ev.id);
    return true;
  }
}
