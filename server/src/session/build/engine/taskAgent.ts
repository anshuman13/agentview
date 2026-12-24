import { randomUUID } from 'node:crypto';
import type { ServerMessage } from '../../../../../shared/protocol.js';
import { errText } from '../../../../../shared/util.js';
import type { Fields } from '../../../../../shared/build/fields.js';
import { providerLabel } from '../../../../../shared/workspace/providers.js';
import { oneLine, type ComparedScreen, type ComparePicture } from '../../../../../shared/build/design.js';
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

const NOT_COMMITTED =
  'Not done yet: this task has no commit. Commit your work and call task_done again. If the task needed no commit, say why in no_commit.';
const notCommitted = (files: string[]) =>
  `Not done yet: your worktree has files that are not committed: ${files.slice(0, 10).join(', ')}. Commit them, or remove what does not belong to the task, and call task_done again.`;
const RECORDED = 'Recorded. The build merges and checks it. End your turn now.';
const STEP_RECORDED = 'Recorded. End your turn now.';
const SHOWN = 'The user sees it now. Hand it in again when the screen changes.';
const NOT_SHOWN = (names: string) =>
  `Not done yet: nobody has seen ${names} as built. Take real pictures and hand them in with screen_done, then call task_done again. When pictures cannot be taken here, call task_done again without them.`;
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
  // What is not committed in the task's own worktree.
  loose(): Promise<string[]>;
  // The names of the screens it changes and has handed in no picture of.
  unseen(): string[];
  // Takes in pictures, or says what is wrong with them.
  shot(r: { screen: string; pictures: ComparePicture[] }): string | { screen: string; pictures: ComparePicture[] };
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
      findings: r.findings.map((f) => ({ serious: f.serious, text: oneLine(f.text) })),
    };
  return { parts: r.parts, left: r.left, unchecked: r.unchecked };
}

// The agent process of one try: turns what its session does into events for the engine, each end once.
export class TaskAgent {
  private s: AgentSession | null = null;
  private over = false;
  private stopping = false;
  // It called task_done, and nothing was sent to it since.
  private finished = false;
  // Its turn ended while a command or helper still runs.
  private waiting = false;
  private quiet = false;
  private lastSeen = Date.now();
  private nearSent = 0;
  // The permission request its agent waits with.
  private asked: string | undefined;
  // It was asked once for pictures.
  private askedShots = false;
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

  private drop() {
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

  private shot(r: { screen: string; pictures: ComparePicture[] }) {
    const got = this.o.shot(r);
    if (typeof got === 'string') return got;
    this.o.report({ kind: 'shot', ...this.who, ...got });
    return SHOWN;
  }

  private readonly link: TaskLink = {
    kind: 'task',
    shot: (r) => this.shot(r),
    step: (r) => this.step(r),
    plan: (input) => this.o.plan(input),
    settled: (tool, input) => this.o.settled(tool, input),
    done: async ({ summary, works, noCommit }) => {
      const loose = await this.o.loose();
      if (loose.length) return notCommitted(loose);
      const commits = await this.o.commits();
      if (commits && !commits.length && !noCommit) return NOT_COMMITTED;
      const unseen = this.o.unseen();
      if (unseen.length && !this.askedShots) {
        this.askedShots = true;
        return NOT_SHOWN(unseen.join(', '));
      }
      this.finished = true;
      const text = noCommit ? `${summary}\nNo commit: ${noCommit}` : summary;
      this.o.report({ kind: 'task_done', ...this.who, summary: text, works, commits: commits ?? [] });
      return RECORDED;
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
      this.turnOver();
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
