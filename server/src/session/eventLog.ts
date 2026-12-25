import type { ChatEvent, ServerMessage, ServerState } from '../../../shared/protocol.js';
import { ROW_WINDOW } from '../../../shared/protocol.js';
import type { History } from '../agent/types.js';
import { EventIndex, MAX_EVENTS, stopAgents, trimHistory } from './events.js';
import { prFrom } from './build/pr.js';
import { stopsOf, withStops } from './stops.js';

export function pageBefore(events: ChatEvent[], id: string, limit = ROW_WINDOW) {
  const at = id ? events.findIndex((e) => e.id === id) : events.length;
  if (at < 0) throw new Error('That event is no longer held');
  const start = Math.max(0, at - Math.min(Math.max(Math.floor(limit), 1), 500));
  return { events: events.slice(start, at), earlier: start };
}

export class EventLog {
  private index = new EventIndex(() => this.state.events);
  private orphans = new Set<string>();

  constructor(
    private state: ServerState,
    private emit: (m: ServerMessage) => void,
    private push: (ev: ChatEvent) => void,
  ) {}

  add(ev: ChatEvent) {
    this.state.events.push(ev);
    this.index.pushed(ev);
    if (this.state.events.length > MAX_EVENTS + 500) this.state.events = trimHistory(this.state.events);
  }

  get(id: string) {
    return this.index.get(id);
  }

  agent(toolUseId: string) {
    return this.index.agent(toolUseId);
  }

  window(limit?: number) {
    if (limit === undefined || this.state.events.length <= limit) return this.state;
    return { ...this.state, events: this.state.events.slice(-limit), earlier: this.state.events.length - limit };
  }

  before(id: string, limit = ROW_WINDOW) {
    return pageBefore(this.state.events, id, limit);
  }

  // Shows these messages instead, with the ones that wait below them.
  show(events: ChatEvent[], waiting: ChatEvent[]) {
    this.state.events = trimHistory([...events.filter((e) => !waiting.includes(e)), ...waiting]);
    this.reinit();
  }

  private reinit() {
    this.emit({ type: 'init', state: this.window(ROW_WINDOW) });
  }

  remove(drop: (e: ChatEvent) => boolean) {
    this.state.events = this.state.events.filter((e) => !drop(e));
    this.reinit();
  }

  // The events move below the finished turn, in the order given. The order changes in place: the set of events and their
  // count stay the same, so the caches keyed on the array (index, costs, edits, live summary) stay valid and are not rebuilt.
  moveToEnd(tail: ChatEvent[]) {
    const moved = new Set(tail);
    const next = [...this.state.events.filter((e) => !moved.has(e)), ...tail];
    for (const [i, e] of next.entries()) this.state.events[i] = e;
    this.reinit();
  }

  // Puts each event before the first one `follows` names, or last.
  putBefore(events: ChatEvent[], follows: (e: ChatEvent, ev: ChatEvent) => boolean) {
    const next = [...this.state.events];
    for (const ev of events) {
      const at = next.findIndex((e) => follows(e, ev));
      next.splice(at < 0 ? next.length : at, 0, ev);
    }
    this.state.events = next;
    this.reinit();
  }

  allow(rule: string) {
    for (const e of this.state.events) {
      if (e.kind === 'blocked' && e.rule === rule && !e.allowed) {
        e.allowed = true;
        this.emit({ type: 'event', event: e });
      }
    }
  }

  // The waiting messages are not in the saved history, so they stay below it, and the cards go back to their place.
  replace(h: History, waiting: ChatEvent[], cards: ChatEvent[] = []) {
    this.state.events = [...this.apply(h), ...waiting];
    this.weave(cards);
    this.reinit();
  }

  // Puts events that are in no transcript between those of the loaded history, by their time.
  weave(events: ChatEvent[]) {
    for (const ev of events) {
      if (this.get(ev.id)) continue;
      const at = this.state.events.findIndex((e) => e.at > ev.at);
      this.state.events.splice(at < 0 ? this.state.events.length : at, 0, ev);
    }
  }

  append(h: History) {
    this.state.events.push(...this.apply(h));
  }

  private apply({ events, context, cache }: History) {
    Object.assign(this.state.session, { context, cache, pr: prFrom(events) ?? this.state.session.pr });
    const kept = trimHistory(withStops(events, stopsOf(this.state.session.sessionId)));
    return [...kept, ...stopAgents(kept, this.orphans, Date.now())];
  }

  orphan(ids: string[]) {
    for (const id of ids) this.orphans.add(id);
    for (const ev of stopAgents(this.state.events, ids, Date.now())) {
      // The stopped agent comes from the same events, so the index has it.
      const agent = this.index.agent((ev as { toolUseId: string }).toolUseId);
      if (agent) this.emit({ type: 'event', event: agent });
      this.push(ev);
    }
  }

  orphanRunning() {
    this.orphan(this.state.events.flatMap((e) => (e.kind === 'agent' && e.status === 'running' ? [e.toolUseId] : [])));
  }

  adopt(toolUseId: string) {
    this.orphans.delete(toolUseId);
  }
}
