import { randomUUID } from 'node:crypto';
import type { ServerMessage } from '../../../../../shared/protocol.js';
import { errText } from '../../../../../shared/util.js';
import type { Fields } from '../../../../../shared/build/fields.js';
import { providerLabel } from '../../../../../shared/workspace/providers.js';
import { oneLine, type ComparedScreen } from '../../../../../shared/build/design.js';
import type { StepReport, TaskLink } from '../../../agent/types.js';
import type { AgentSession } from '../../session.js';
import { requestText } from './questions.js';
import type { BuildEvent, Say, StepOut } from './types.js';

export type Sent = BuildEvent extends infer E ? (E extends BuildEvent ? Omit<E, 'at'> : never) : never;

// The provider cannot resume the session.
export class SessionLost extends Error {}

const SILENT_MS = 8 * 60_000;
const TICK_MS = 15_000;
// How long a finished agent gets for its last words.
const LAST_WORDS_MS = 20_000;
// No agent starts at this much of the 5-hour window.
const NEAR_LIMIT_PCT = 95;

const NOTHING =
  'Not done yet: this task has changed nothing. Finish it and call task_done again. If it needed no change, say why in no_commit.';
const CHECKING = 'Mekk checks and commits it now. End your turn: the result comes as a message here.';
const STEP_RECORDED = 'Recorded. End your turn now.';
const ASKED = 'The user has the question. End your turn now: the answer comes as a message here.';

// Slash commands are for chats: /clear in a task would lose its brief.
const words = (say: Say) => (say.from === 'you' ? `Message from the user:\n${say.text}` : say.text);
const idsOf = (says: Say[]) => says.map((s) => s.id);

type Options = {
  kind: TaskLink['kind'];
  task: number;
  try: number;
  session?: string;
  open(link: TaskLink): Promise<AgentSession>;
  closed(s: AgentSession): void;
  report(e: Sent): void;
  // The task's commits so far; null where there is nothing to commit to.
  commits(): Promise<string[] | null>;
  // What the task has not committed.
  loose(): Promise<string[]>;
  // Checks and commits the piece the agent is at. again: what it has to fix. place: the subtask that is done now, and
  // next what to tell the agent when another one follows. Null when it was cut off.
  prove(cut: AbortSignal): Promise<{ again: string } | { place?: number; next?: string } | null>;
  compared(r: Extract<StepReport, { kind: 'review' }>): string | ComparedScreen[];
  // Writes the plan of what a search found, and takes in the find, or says what is wrong with it.
  plan(input: Fields): string;
  found(r: Extract<StepReport, { kind: 'look' }>): string | StepOut;
  // Whether you allowed or refused this call before the build started.
  settled(tool: string, input: Fields): boolean | undefined;
};

// What a step handed in, as the state keeps it.
function outOf(r: Exclude<StepReport, { kind: 'look' }>): StepOut {
  if (r.kind === 'review')
    return {
      checked: r.checked,
      unchecked: r.unchecked,
      findings: r.findings.map(({ serious, text, task }) => ({
        serious,
        text: oneLine(text),
        ...(task && { built: task }),
      })),
    };
  return { parts: r.parts, left: r.left, unchecked: r.unchecked };
}

// The agent process of one try: turns what its session does into events for the engine, each end once.
export class TaskAgent {
  private s: AgentSession | null = null;
  private over = false;
  private stopping = false;
  // Its piece is checked now.
  private proof: AbortController | undefined;
  // It called task_done, and nothing was sent to it since.
  private finished = false;
  // Its turn ended while a command or helper still runs.
  private waiting = false;
  private quiet = false;
  private lastSeen = Date.now();
  private nearSent = 0;
  // The permission request its agent waits with.
  private asked: string | undefined;
  private timer: NodeJS.Timeout | undefined;
  // The engine's messages in a prompt, by the prompt's id, and the prompts the agent was given but has not acted on yet.
  private says = new Map<string, number[]>();
  private given = new Set<string>();
  private early: Say[] = [];

  constructor(private o: Options) {
    this.link.kind = o.kind;
  }

  private get who() {
    return { task: this.o.task, try: this.o.try };
  }

  get session() {
    return this.o.session;
  }

  async begin(text: () => Promise<string>, says: Say[]) {
    try {
      const prompt = [await text(), ...says.map(words)].filter(Boolean).join('\n\n');
      const s = await this.o.open(this.link);
      this.s = s;
      if (this.over) return this.drop();
      if (this.stopping) return this.end('Stopped');
      s.onMessage((m) => this.on(m));
      this.timer = setInterval(() => this.tick(), TICK_MS);
      this.timer.unref?.();
      if (this.o.session) this.o.report({ kind: 'agent_started', ...this.who, session: this.o.session });
      const id = randomUUID();
      this.says.set(id, idsOf(says));
      s.pushEvent({ id, kind: 'user', text: prompt, at: Date.now() });
      s.enqueue(prompt, id, true);
      if (this.early.length) this.tell(this.early.splice(0));
    } catch (err) {
      if (err instanceof SessionLost) this.link.lost(err.message);
      else this.end(errText(err));
    }
  }

  tell(says: Say[]) {
    this.cutProof();
    this.finished = this.waiting = false;
    if (this.over) return;
    if (!this.s) return void this.early.push(...says);
    const id = randomUUID();
    this.says.set(id, idsOf(says));
    void this.s.queueNext(says.map(words).join('\n\n'), id).catch((err) => this.end(errText(err)));
  }

  stop() {
    if (this.over || this.stopping) return;
    this.stopping = true;
    if (!this.s) return;
    if (this.finished && this.s.state.session.running) setTimeout(() => void this.halt(), LAST_WORDS_MS).unref?.();
    else void this.halt();
  }

  // Leaves without a word to the engine, for a host that ends.
  abandon() {
    this.over = true;
    this.drop();
  }

  private async halt() {
    if (this.over || !this.s) return;
    if (this.s.state.session.running) {
      await this.s.interrupt();
      // The end of the turn or of the process follows; the session kills a process that does not stop.
      if (this.s.state.session.running && this.s.state.session.stopping) return;
    }
    this.end('Stopped');
  }

  // It changes something again, or is gone: what is checked now no longer counts.
  private cutProof() {
    this.proof?.abort();
    this.proof = undefined;
  }

  private async prove(r: { summary: string; works?: string }) {
    this.cutProof();
    const proof = new AbortController();
    this.proof = proof;
    const done = await this.o.prove(proof.signal).catch((err) => ({ again: errText(err) }));
    const commits = await this.o.commits().catch(() => null);
    if (this.over || this.proof !== proof || !done) return;
    this.proof = undefined;
    if ('again' in done) return this.o.report({ kind: 'not_proven', ...this.who, detail: done.again });
    const { place, next } = done;
    if (next) this.o.report({ kind: 'subtask_done', ...this.who, ...r, place: place as number, next });
    else this.o.report({ kind: 'task_done', ...this.who, ...r, place, commits: commits ?? [] });
  }

  private drop() {
    this.cutProof();
    clearInterval(this.timer);
    const { s } = this;
    if (!s) return;
    s.close();
    this.o.closed(s);
  }

  private close() {
    if (this.over) return false;
    this.over = true;
    this.drop();
    return true;
  }

  private end(reason: string, passes = false) {
    if (this.close()) this.o.report({ kind: 'agent_ended', ...this.who, reason, passes });
  }

  private step(r: StepReport) {
    const screens = r.kind === 'review' ? this.o.compared(r) : undefined;
    if (typeof screens === 'string') return screens;
    const out = r.kind === 'look' ? this.o.found(r) : outOf(r);
    if (typeof out === 'string') return out;
    this.finished = true;
    this.o.report({ kind: 'step_done', ...this.who, out, ...(screens && { screens }) });
    return STEP_RECORDED;
  }

  private readonly link: TaskLink = {
    kind: 'task',
    step: (r) => this.step(r),
    plan: (input) => this.o.plan(input),
    settled: (tool, input) => this.o.settled(tool, input),
    done: async ({ summary, works, noCommit }) => {
      const commits = await this.o.commits();
      if (commits && !commits.length && !noCommit && !(await this.o.loose()).length) return NOTHING;
      this.finished = true;
      void this.prove({ summary: noCommit ? `${summary}\nNo commit: ${noCommit}` : summary, works });
      return CHECKING;
    },
    blocked: ({ question, example, answers }) => {
      this.o.report({ kind: 'task_blocked', ...this.who, needs: { text: question, example, answers } });
      return ASKED;
    },
    turnEnded: ({ failed, passing, limit }) => {
      if (this.over) return;
      if (this.stopping) return this.end('Stopped');
      if (limit) {
        if (this.close()) this.o.report({ kind: 'limit', ...this.who, until: limit });
        return;
      }
      if (failed) return this.end(passing ?? failed, Boolean(passing));
      this.taken(this.unread());
      if (!this.proof) this.turnOver();
    },
    exited: () => {
      if (this.stopping) this.end('Stopped');
      else this.end(`${this.s ? providerLabel(this.s.driver.provider) : 'The agent'} exited`, true);
    },
    lost: (reason) => {
      if (this.close()) this.o.report({ kind: 'session_lost', ...this.who, reason });
    },
  };

  private on(m: ServerMessage) {
    if (this.over) return;
    if (m.type === 'pending' || m.type === 'resolved') return this.asks();
    if (m.type === 'session') return this.sessionChanged(m.session.sessionId);
    if (m.type === 'append') this.lastSeen = Date.now();
    if (m.type !== 'event') return m.type === 'append' ? this.taken() : undefined;
    this.lastSeen = Date.now();
    const { event } = m;
    if (event.kind === 'assistant' || event.kind === 'tool_use') this.taken();
    if (event.kind !== 'user' || !this.says.has(event.id)) return;
    if (event.queued) this.given.delete(event.id);
    else this.given.add(event.id);
  }

  // One at a time: the next one is told of once this is answered.
  private asks() {
    const req = this.s?.state.pending[0];
    if (this.stopping || req?.id === this.asked) return;
    this.lastSeen = Date.now();
    if (this.asked) this.o.report({ kind: 'asking', ...this.who });
    this.asked = req?.id;
    if (req) this.o.report({ kind: 'asking', ...this.who, what: requestText(req) });
  }

  private sessionChanged(id?: string | null) {
    if (id && !this.o.session) {
      this.o.session = id;
      this.o.report({ kind: 'agent_started', ...this.who, session: id });
    } else if (id && id !== this.o.session) return this.link.lost('The provider opened another session');
    const five = this.s?.state.session.usage?.fiveHour;
    const reset = five?.resetsAt ?? 0;
    if (!five || five.pct < NEAR_LIMIT_PCT || reset <= Date.now() || reset === this.nearSent) return;
    this.nearSent = reset;
    this.o.report({ kind: 'limit', until: reset });
  }

  // What missed the turn's last step. Claude starts a turn for it by itself.
  private unread() {
    return [...this.given].filter((id) => this.s?.driver.read?.(id) === false);
  }

  // The agent did something after it was given these prompts, so it has them.
  private taken(except: string[] = []) {
    for (const id of this.given) {
      if (except.includes(id)) continue;
      for (const say of this.says.get(id) ?? []) this.o.report({ kind: 'said', ...this.who, id: say });
      this.says.delete(id);
      this.given.delete(id);
    }
  }

  private busy() {
    const { s } = this;
    if (!s) return false;
    const helpers = s.state.events.some((e) => e.kind === 'agent' && e.status === 'running');
    // With an unread message it waits for that turn. When none comes it is stopped as silent, and the message goes again.
    const messages = s.queuedMessages.length + this.unread().length;
    return helpers || Boolean(s.driver.runningTasks?.().length) || messages > 0;
  }

  private turnOver() {
    this.waiting = this.busy();
    this.quiet = false;
    this.o.report({ kind: 'turn_ended', ...this.who, busy: this.waiting });
  }

  private tick() {
    const { s } = this;
    if (!s || this.over || this.stopping || this.finished) return;
    const { running } = s.state.session;
    if (s.state.pending.length) this.lastSeen = Date.now();
    // A background command shows in no event while it runs, only in its output.
    for (const { activeAt = 0 } of s.driver.runningTasks?.() ?? []) this.lastSeen = Math.max(this.lastSeen, activeAt);
    if ((running || this.waiting) && Date.now() - this.lastSeen > SILENT_MS)
      return this.o.report({ kind: 'silence', ...this.who });
    // What ran on has ended. Claude starts a turn for it by itself, so the turn counts as over one tick later.
    if (running || !this.waiting || this.busy()) this.quiet = false;
    else if (this.quiet) this.turnOver();
    else this.quiet = true;
  }
}
