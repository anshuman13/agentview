// A chat of the stub that answers a prompt as the server does (session/prompts.ts, messageQueue.ts, turn.ts): a few steps,
// a streamed reply, then done. A message sent meanwhile waits for the next step.
import type { ChatEvent, ClientMessage, ServerMessage, ServerState, SessionUpdate } from '../../shared/protocol';

type UserEvent = Extract<ChatEvent, { kind: 'user' }>;
// `tell` sends to the window while it shows this chat, `listed` sends the chat list again.
type Wire = { tell: (m: ServerMessage) => void; listed: () => void };

const STEPS: [tool: string, input: Record<string, unknown>, output: string][] = [
  ['Read', { file_path: '/repo/src/login.ts' }, 'export const ttl = 0;'],
  ['Grep', { pattern: 'ttl', path: '/repo/src' }, 'src/login.ts'],
  ['Bash', { command: 'bun test login', description: 'Run the login tests' }, '4 pass, 0 fail'],
];
const WORDS = 'The session now lasts one day, and the four login tests pass. I left the rest of the file as it was.';
const STOP_MS = 300;

// How long a step takes. A long one keeps the chat at work for a picture.
let pace = 1500;
export const paceMs = () => pace;
export function setPace(ms: number) {
  if (!(ms >= 10 && ms <= 600_000)) return false;
  pace = ms;
  return true;
}

export class Talk {
  title = '';
  private n = 0;
  private timer: Timer | undefined;
  // Handed to the agent and not read, waiting for a turn of their own, and the ones Stop holds back.
  private handed: UserEvent[] = [];
  private queued: UserEvent[] = [];
  private held: { ids: Set<string>; followed: boolean } | null = null;
  private openStep: string | null = null;
  private reply: Extract<ChatEvent, { kind: 'assistant' }> | null = null;

  constructor(
    readonly state: ServerState,
    private wire: Wire,
  ) {}

  get id() {
    return this.state.session.id;
  }
  get running() {
    return this.state.session.running;
  }

  // False when the command is not one of a chat's own.
  take(msg: ClientMessage): boolean {
    switch (msg.type) {
      case 'prompt':
        this.prompt(msg.text, msg.id);
        return true;
      case 'queue':
        this.queueNext(msg.text, msg.id);
        return true;
      case 'steer':
        this.steer(msg.text, msg.id);
        return true;
      case 'send_now':
        this.sendNow(msg.id);
        return true;
      case 'unqueue':
        this.unqueue(msg.id);
        return true;
      case 'interrupt':
        this.stop();
        return true;
      case 'set_model':
        this.session({ model: msg.model });
        return true;
      case 'set_effort':
        this.session({ effort: msg.effort as SessionUpdate['effort'] });
        return true;
      case 'set_permission_mode':
        this.session({ permissionMode: msg.mode });
        return true;
      default:
        return false;
    }
  }

  private session(patch: Partial<SessionUpdate>) {
    Object.assign(this.state.session, patch);
    const { commands: _, mcp: __, ...session } = this.state.session;
    this.wire.tell({ type: 'session', session });
  }
  private event(event: ChatEvent) {
    const at = this.state.events.findIndex((e) => e.id === event.id);
    if (at < 0) this.state.events.push(event);
    else this.state.events[at] = event;
    this.wire.tell({ type: 'event', event: { ...event } });
  }
  private init() {
    this.wire.tell({ type: 'init', state: this.state });
  }
  private known(id: string) {
    return this.state.events.some((e) => e.id === id);
  }
  private next(kind: string) {
    return `${this.id}-${kind}${++this.n}`;
  }

  private prompt(text: string, id = this.next('u')) {
    if (this.known(id)) return;
    if (this.held) this.held.followed = true;
    if (this.running) return this.wait(this.queued, text, id);
    this.event({ id, kind: 'user', text, at: Date.now() });
    this.start(text);
  }
  private queueNext(text: string, id = this.next('u')) {
    if (this.known(id)) return;
    if (!this.running || this.state.session.stopping || text.startsWith('/')) return this.prompt(text, id);
    if (this.held) this.held.followed = true;
    this.wait(this.handed, text, id, true);
  }
  private wait(list: UserEvent[], text: string, id: string, midTurn = false) {
    const ev: UserEvent = { id, kind: 'user', text, at: Date.now(), queued: true, removable: true };
    if (midTurn) ev.midTurn = true;
    list.push(ev);
    this.event(ev);
  }
  private steer(text: string, id = this.next('u')) {
    if (this.known(id)) return;
    if (this.held) this.held.followed = true;
    const ev: UserEvent = { id, kind: 'user', text, at: Date.now(), stopping: this.running };
    this.event(ev);
    if (!this.running) return this.start(text);
    this.read();
    this.halt();
    this.later(STOP_MS, () => {
      this.event({ ...ev, stopping: false });
      this.start(text);
    });
  }
  private sendNow(id: string) {
    const ev = this.drop(id);
    if (!ev) return;
    this.init();
    this.steer(ev.text);
  }
  private unqueue(id: string) {
    if (this.drop(id)) return this.init();
    const ev = this.state.events.find((e) => e.id === id);
    if (ev?.kind === 'user') this.event({ ...ev, alreadyRead: true });
  }
  // Takes a waiting message out of the chat.
  private drop(id: string) {
    const ev = [...this.queued, ...this.handed].find((e) => e.id === id);
    if (!ev) return undefined;
    this.queued = this.queued.filter((e) => e !== ev);
    this.handed = this.handed.filter((e) => e !== ev);
    this.state.events = this.state.events.filter((e) => e.id !== id);
    if (!this.queued.some((e) => this.held?.ids.has(e.id))) this.hold(false);
    return ev;
  }

  private stop() {
    if (!this.running || this.state.session.stopping) return;
    for (const { midTurn: _, ...ev } of this.handed.splice(0)) {
      this.queued.push(ev);
      this.event(ev);
    }
    this.hold(true);
    this.session({ stopping: true });
    this.later(STOP_MS, () => {
      this.halt(true);
      this.idle();
    });
  }
  private hold(on: boolean) {
    this.held = on && this.queued.length ? { ids: new Set(this.queued.map((e) => e.id)), followed: false } : null;
    if (Boolean(this.state.session.queueHeld) !== Boolean(this.held))
      this.session({ queueHeld: this.held ? { until: null } : null });
  }

  private later(ms: number, then: () => void) {
    clearTimeout(this.timer);
    this.timer = setTimeout(then, ms);
  }
  // The agent read what it was handed.
  private read() {
    for (const ev of this.handed.splice(0)) this.event({ ...ev, queued: false });
  }
  private start(text: string) {
    this.title ||= text.split('\n')[0]?.slice(0, 80) ?? '';
    this.state.status = 'Working';
    const sessionId = this.state.session.sessionId ?? `s-${this.id}`;
    this.session({ sessionId, running: true, stopping: false, turn: { startedAt: Date.now(), tokens: 0 } });
    this.wire.tell({ type: 'status', text: 'Working' });
    this.wire.listed();
    this.later(pace / 2, () => this.step(0));
  }
  private step(i: number) {
    const step = STEPS[i];
    if (!step) return this.say();
    const [name, input, text] = step;
    const id = this.next('t');
    this.openStep = id;
    this.event({ id, kind: 'tool_use', name, input, summary: '', at: Date.now() });
    this.later(pace, () => {
      this.openStep = null;
      this.event({ id: `${id}r`, kind: 'tool_result', toolUseId: id, text, isError: false, at: Date.now() });
      this.read();
      this.step(i + 1);
    });
  }
  private say() {
    const parts = WORDS.split(/(?<= )/);
    const reply = { id: this.next('a'), kind: 'assistant' as const, text: '', streaming: true, at: Date.now() };
    this.reply = reply;
    this.event(reply);
    const add = (i: number) => {
      const text = parts[i];
      if (text === undefined) return this.done();
      this.wire.tell({ type: 'append', id: reply.id, offset: reply.text.length, text });
      reply.text += text;
      this.later(pace / parts.length, () => add(i + 1));
    };
    add(0);
  }
  private result(text: string, stopped = false) {
    if (this.reply) this.event({ ...this.reply, streaming: false });
    this.reply = null;
    const end = { text, costUsd: 0.02, isError: false, at: Date.now(), ...(stopped && { stopped }) };
    this.event({ id: this.next('r'), kind: 'result', ...end });
  }
  // The turn ended on purpose, by Stop or for a newer message, with its step or reply cut off.
  private halt(byYou = false) {
    const id = this.openStep;
    this.openStep = null;
    const cut = { text: 'Stopped', isError: true, stopped: true, at: Date.now() };
    if (id) this.event({ id: `${id}r`, kind: 'tool_result', toolUseId: id, ...cut });
    this.result('', byYou);
  }
  private done() {
    const more = this.handed.at(-1);
    this.read();
    this.result(WORDS);
    // Handed too late for a step, so the agent answers it in a turn of its own.
    if (more) return this.start(more.text);
    if (this.held?.followed && this.queued.every((e) => this.held?.ids.has(e.id))) this.hold(false);
    this.idle();
  }
  private idle() {
    const ev = this.queued.find((e) => !this.held?.ids.has(e.id));
    if (ev) {
      this.queued = this.queued.filter((e) => e !== ev);
      const sent = { ...ev, queued: false, at: Date.now() };
      const moved = new Set([ev, ...this.queued].map((e) => e.id));
      this.state.events = [...this.state.events.filter((e) => !moved.has(e.id)), sent, ...this.queued];
      this.init();
      return this.start(ev.text);
    }
    this.state.status = 'Idle';
    this.session({ running: false, stopping: false, turn: null });
    this.wire.tell({ type: 'status', text: 'Idle' });
    this.wire.listed();
  }
}
