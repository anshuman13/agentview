import { randomUUID } from 'node:crypto';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import { roundOf } from '../../../../shared/workspace/edits.js';
import { addTokens, type TurnTokens } from '../../../../shared/finance/prices.js';
import type { ChatRun, Round, RoundOutcome } from '../../../../shared/protocol.js';
import { APPROVE, BLOCKED, FAILED, REPEATED, STALLED } from '../../../../shared/build/build.js';

const ANSWERED = [BLOCKED, FAILED, STALLED, REPEATED];

export const WAITING = 'waiting for your approval';
export const READY = 'Ready for review';
export const STOPPED_BY_YOU = 'you stopped it';

const KEEP_ENDED = 100;
const KEEP_ROUNDS = 50;
const SAVE_MS = 1000;
const SHOW_ENDED = 10;
const SHOW_ENDED_MS = 24 * 3_600_000;

type NewRun = Pick<ChatRun, 'kind' | 'sessionId' | 'chatId' | 'title' | 'what' | 'provider'> &
  Partial<
    Pick<
      ChatRun,
      | 'round'
      | 'max'
      | 'nextAt'
      | 'tries'
      | 'cwd'
      | 'jobId'
      | 'branch'
      | 'repo'
      | 'worktree'
      | 'paseo'
      | 'spec'
      | 'until'
      | 'auto'
      | 'phase'
    >
  >;

export const firstSentence = (text: string, max = 120) =>
  text
    .trim()
    .split(/(?<=[.!?])\s|\n/)[0]
    .slice(0, max)
    .trim();

export const ROUND_INSTRUCTION =
  'Reply with the answer or result first, in plain sentences, with no narration of what you did. Then finish with one last line: ROUND: <done|progress|blocked|question|nothing> <one sentence>. The line is shown on the chat row and the run card and its first sentence is the push text, so name what changed, in at most 100 characters; use nothing when there was nothing to do.';

// The outcome of a run's turn from its reply: the ROUND line, else progress with the first sentence.
export function roundResult(text: string, { failed = false } = {}): { outcome: RoundOutcome; line: string } {
  const parsed = roundOf(text);
  if (failed) return { outcome: 'failed', line: parsed?.line || firstSentence(text) };
  return parsed ?? { outcome: 'progress', line: firstSentence(text) };
}

// The tries still in the run: Keep drops the others.
export const openTries = (run: ChatRun) => (run.tries ?? []).filter((t) => !t.dropped);

const allReported = (run: ChatRun) => openTries(run).every((t) => run.rounds.some((r) => r.n === t.n));

// A blocked or question round, or a pause for approval, until a later round or a message from the user.
const mark = (r: ChatRun) => {
  r.needsYou =
    r.state !== 'done' &&
    (Boolean(r.asked) ||
      r.review === 'pending' ||
      (r.state === 'paused' &&
        (r.why === WAITING || r.why === APPROVE || r.why === BLOCKED || r.why === FAILED || r.why === REPEATED)));
};

// All runs of the host. Active ones and the latest ended ones are saved to file, each with its last rounds.
export class Runs {
  private runs: ChatRun[];
  private timer: NodeJS.Timeout | null = null;
  // Counts changes, so the host sends runs only after one.
  version = 0;
  // Set while a host restart is pending: builds do not start their next step until it is cleared or the new host is up.
  holdSteps = false;

  constructor(
    private file: string | null = null,
    private onChange: () => void = () => undefined,
    private onEnd: (run: ChatRun) => void = () => undefined,
    private onReported: (run: ChatRun) => void = () => undefined,
  ) {
    const saved = file ? readJsonSync<unknown>(file, []) : [];
    this.runs = Array.isArray(saved)
      ? saved.filter(
          (r): r is ChatRun =>
            typeof r?.id === 'string' &&
            Array.isArray(r.rounds) &&
            (r.kind === 'tries' || r.kind === 'job' || r.kind === 'build'),
        )
      : [];
    // A restart drops every open permission card, so no answer can resume a run that waited on one.
    for (const r of this.runs) {
      if (r.state === 'paused' && r.why === WAITING) Object.assign(r, { state: 'running', why: '' });
      mark(r);
    }
  }

  list() {
    return this.runs;
  }

  // What clients get: open runs and the last runs that ended in the past day.
  shown(now = Date.now()) {
    const recent = this.runs
      .filter((r) => r.state === 'done' && now - (r.endedAt ?? 0) < SHOW_ENDED_MS)
      .slice(-SHOW_ENDED);
    return this.runs.filter((r) => r.state !== 'done' || recent.includes(r));
  }

  get(id: string | undefined) {
    return this.runs.find((r) => r.id === id);
  }

  nextRoundN(id: string | undefined) {
    return (this.get(id)?.rounds.at(-1)?.n ?? 0) + 1;
  }

  // The run a chat is on now, if any.
  activeFor(chatId: string) {
    return this.runs.filter((r) => r.chatId === chatId && r.state !== 'done').at(-1);
  }

  // The scheduled coding job a chat is working on, until it ends.
  jobFor(chatId: string) {
    return this.runs.find((r) => r.kind === 'job' && r.chatId === chatId && r.state !== 'done');
  }

  // The open job run of a Claude session, which stays the same across restarts.
  jobOfSession(sessionId: string | null | undefined) {
    return sessionId
      ? this.runs.find((r) => r.kind === 'job' && r.sessionId === sessionId && r.state !== 'done')
      : undefined;
  }

  start(init: NewRun) {
    const run: ChatRun = {
      round: 0,
      max: 0,
      nextAt: null,
      ...init,
      id: randomUUID(),
      startedAt: Date.now(),
      endedAt: null,
      state: 'running',
      why: '',
      rounds: [],
      needsYou: false,
    };
    this.runs.push(run);
    this.touch();
    return run.id;
  }

  // The build run a chat is on, until it ends.
  buildFor(chatId: string) {
    return this.runs.find((r) => r.kind === 'build' && r.chatId === chatId && r.state !== 'done');
  }

  update(
    id: string | undefined,
    patch: Partial<
      Pick<
        ChatRun,
        | 'chatId'
        | 'sessionId'
        | 'state'
        | 'why'
        | 'round'
        | 'max'
        | 'nextAt'
        | 'review'
        | 'pr'
        | 'spec'
        | 'phase'
        | 'clearing'
        | 'pausing'
        | 'idle'
        | 'progress'
        | 'task'
        | 'until'
        | 'helpers'
      >
    >,
  ) {
    const run = this.get(id);
    if (!run || run.state === 'done') return;
    Object.assign(run, patch);
    this.touch();
  }

  // A chat that has no Claude session yet gets one with its first turn.
  bind(chatId: string, sessionId: string) {
    let changed = false;
    for (const r of this.runs) {
      if (r.chatId === chatId && !r.sessionId) {
        r.sessionId = sessionId;
        changed = Boolean(sessionId);
      }
      for (const t of r.tries ?? [])
        if (t.chatId === chatId && !t.sessionId) {
          t.sessionId = sessionId;
          changed = Boolean(sessionId);
        }
    }
    if (changed) this.touch();
  }

  addRound(id: string | undefined, round: Omit<Round, 'at'>) {
    const run = this.get(id);
    if (!run || run.state === 'done') return;
    run.rounds.push({ ...round, at: Date.now() });
    run.tokens = addTokens(run.tokens, round.tokens);
    run.asked = round.outcome === 'blocked' || round.outcome === 'question';
    this.touch();
  }

  // A turn of a try chat ends: its report is a round of the tries run. The last try to report fires onReported once.
  reportTry(sessionId: string, report: { outcome: RoundOutcome; line: string; tokens?: TurnTokens }) {
    const run = this.runs.find((r) => r.state !== 'done' && openTries(r).some((t) => t.sessionId === sessionId));
    const n = run && openTries(run).find((t) => t.sessionId === sessionId)?.n;
    if (!run || !n) return;
    const before = allReported(run);
    this.addRound(run.id, { n, ...report, line: `Try ${n}: ${report.line}` });
    if (!before && allReported(run)) this.onReported(run);
  }

  // The kept try stays; the other tries are archived, which ends the run if it is still going.
  keep(id: string | undefined, n: number) {
    const run = this.get(id);
    if (!run?.tries?.some((t) => t.n === n)) return;
    for (const t of run.tries) t.dropped = t.n !== n;
    this.end(id, `kept try ${n}`);
    this.touch();
  }

  end(id: string | undefined, why: string) {
    const run = this.get(id);
    if (!run || run.state === 'done') return;
    Object.assign(run, { state: 'done', why, endedAt: Date.now(), nextAt: null });
    this.touch();
    this.onEnd(run);
  }

  // A message from the user in the chat answers a blocked or question round.
  answer(chatId: string) {
    const asked = this.runs.filter((r) => r.chatId === chatId && r.asked);
    for (const r of asked) r.asked = false;
    // A new turn on the chat of a run waiting for review takes it back from review.
    const reviewed = this.runs.filter((r) => r.kind === 'job' && r.chatId === chatId && r.review === 'pending');
    for (const r of reviewed) Object.assign(r, { state: 'running', why: '', review: undefined });
    // Your answer to a blocked or stalled build starts it again at once, so its card does not say Needs you while it works.
    const waiting = this.runs.filter(
      (r) => r.kind === 'build' && r.chatId === chatId && r.state === 'paused' && ANSWERED.includes(r.why),
    );
    for (const r of waiting) Object.assign(r, { state: 'running', why: '' });
    if (asked.length || reviewed.length || waiting.length) this.touch();
  }

  // After a restart, a run no chat took back is over.
  endExcept(keep: (string | undefined)[], why: string) {
    for (const r of this.runs) if (r.state !== 'done' && !keep.includes(r.id)) this.end(r.id, why);
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.file) writeJsonSync(this.file, this.runs);
  }

  private touch() {
    const ended = this.runs.filter((r) => r.state === 'done').sort((a, b) => Number(b.endedAt) - Number(a.endedAt));
    const drop = new Set(ended.slice(KEEP_ENDED));
    this.runs = this.runs.filter((r) => !drop.has(r));
    for (const r of this.runs) if (r.rounds.length > KEEP_ROUNDS) r.rounds = r.rounds.slice(-KEEP_ROUNDS);
    for (const r of this.runs) mark(r);
    this.version++;
    this.onChange();
    if (this.file && !this.timer) {
      this.timer = setTimeout(() => this.flush(), SAVE_MS);
      this.timer.unref();
    }
  }
}
