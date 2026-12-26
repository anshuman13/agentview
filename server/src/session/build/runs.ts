import { randomUUID } from 'node:crypto';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import { roundOf } from '../../../../shared/workspace/edits.js';
import { addTokens } from '../../../../shared/usage/prices.js';
import type { ChatRun, Round, RoundOutcome } from '../../../../shared/protocol.js';
import { ANSWERED, APPROVE, BLOCKED, FAILED, REPEATED, RETRYING } from '../../../../shared/build/build.js';
import { specWaits } from '../../../../shared/build/comments.js';
import { CHOOSE_PATH, LOOK_AT_BUILT, LOOK_AT_DESIGN } from '../../../../shared/build/design.js';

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
      | 'cwd'
      | 'jobId'
      | 'branch'
      | 'repo'
      | 'worktree'
      | 'paseo'
      | 'spec'
      | 'until'
      | 'more'
      | 'auto'
      | 'phase'
      | 'setHelpers'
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

export function roundResult(text: string, { failed = false } = {}): { outcome: RoundOutcome; line: string } {
  const parsed = roundOf(text);
  if (failed) return { outcome: 'failed', line: parsed?.line || firstSentence(text) };
  return parsed ?? { outcome: 'progress', line: firstSentence(text) };
}

// The pauses of a run that wait for you.
const NEEDS_YOU = [WAITING, APPROVE, BLOCKED, FAILED, REPEATED, CHOOSE_PATH, LOOK_AT_DESIGN, LOOK_AT_BUILT];

const mark = (r: ChatRun) => {
  r.waits = r.state === 'done' ? undefined : specWaits(r);
  r.needsYou =
    r.state !== 'done' &&
    (Boolean(r.asked) || r.review === 'pending' || (r.state === 'paused' && NEEDS_YOU.includes(r.why)));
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
    private onEnd: (run: ChatRun, failed: boolean) => void = () => undefined,
    private onNeeds: (run: ChatRun) => void = () => undefined,
  ) {
    const saved = file ? readJsonSync<unknown>(file, []) : [];
    this.runs = Array.isArray(saved)
      ? saved.filter(
          (r): r is ChatRun =>
            typeof r?.id === 'string' && Array.isArray(r.rounds) && (r.kind === 'job' || r.kind === 'build'),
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

  // Of the builds on the engine the first open one goes on; the others wait behind it.
  activeFor(chatId: string) {
    const open = this.runs.filter((r) => r.chatId === chatId && r.state !== 'done');
    return open.find((r) => r.engine) ?? open.at(-1);
  }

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

  // The chat's build that runs in the chat itself. One on the engine has sessions of its own.
  buildFor(chatId: string) {
    return this.runs.find((r) => r.kind === 'build' && !r.engine && r.chatId === chatId && r.state !== 'done');
  }

  // The record of a build on the engine, made from its state. An ended one opens again when its build goes on.
  show(run: Omit<ChatRun, 'needsYou' | 'chatId' | 'sessionId'>, owner: Pick<ChatRun, 'chatId' | 'sessionId'>) {
    const old = this.get(run.id);
    const next = { needsYou: false, ...(old ?? owner), ...run };
    if (old && JSON.stringify({ ...next, needsYou: old.needsYou }) === JSON.stringify(old)) return;
    const ends = run.state === 'done' && old && old.state !== 'done';
    if (old) Object.assign(old, next);
    else this.runs.push(next);
    this.touch();
    if (ends) this.onEnd(next, false);
  }

  // A chat that opens again takes its builds on the engine back.
  own(id: string, chatId: string) {
    const run = this.get(id);
    if (!run?.engine || run.chatId === chatId) return;
    run.chatId = chatId;
    this.touch();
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
        | 'specAt'
        | 'steps'
        | 'phase'
        | 'design'
        | 'clearing'
        | 'pausing'
        | 'idle'
        | 'progress'
        | 'task'
        | 'until'
        | 'more'
        | 'helpers'
        | 'setHelpers'
        | 'sent'
        | 'retry'
        | 'retries'
        | 'work'
        | 'proofs'
        | 'base'
        | 'sessions'
        | 'check'
        | 'comments'
      >
    >,
  ) {
    const run = this.get(id);
    if (!run || run.state === 'done') return;
    Object.assign(run, patch);
    this.touch();
  }

  bind(chatId: string, sessionId: string) {
    let changed = false;
    for (const r of this.runs) {
      if (r.chatId === chatId && !r.sessionId) {
        r.sessionId = sessionId;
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
    // An unattended build goes on without your answer.
    run.asked = !run.auto && (round.outcome === 'blocked' || round.outcome === 'question');
    this.touch();
  }

  end(id: string | undefined, why: string, failed = false) {
    const run = this.get(id);
    if (!run || run.state === 'done') return;
    Object.assign(run, { state: 'done', why, endedAt: Date.now(), nextAt: null });
    this.touch();
    this.onEnd(run, failed);
  }

  // Its chat is deleted.
  drop(ids: string[]) {
    if (!this.runs.some((r) => ids.includes(r.id))) return;
    this.runs = this.runs.filter((r) => !ids.includes(r.id));
    this.touch();
    this.flush();
  }

  answer(chatId: string) {
    // A message in the chat answers no build on the engine: those have their own.
    const asked = this.runs.filter((r) => r.chatId === chatId && r.asked && !r.engine);
    for (const r of asked) r.asked = false;
    // A new turn on the chat of a run waiting for review takes it back from review.
    const reviewed = this.runs.filter((r) => r.kind === 'job' && r.chatId === chatId && r.review === 'pending');
    for (const r of reviewed) Object.assign(r, { state: 'running', why: '', review: undefined });
    // Your answer to a blocked or stalled build starts it again at once, so its card does not say Needs you while it works.
    const waiting = this.runs.filter(
      (r) =>
        r.kind === 'build' &&
        !r.engine &&
        r.chatId === chatId &&
        r.state === 'paused' &&
        (ANSWERED.includes(r.why) || r.why.startsWith(RETRYING)),
    );
    for (const r of waiting) Object.assign(r, { state: 'running', why: '', nextAt: null });
    if (asked.length || reviewed.length || waiting.length) this.touch();
  }

  endExcept(keep: (string | undefined)[], why: string) {
    for (const r of this.runs) if (r.state !== 'done' && !r.engine && !keep.includes(r.id)) this.end(r.id, why);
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
    const waited = new Set(this.runs.filter((r) => r.needsYou));
    for (const r of this.runs) mark(r);
    this.version++;
    this.onChange();
    for (const r of this.runs) if (r.needsYou && !waited.has(r)) this.onNeeds(r);
    if (this.file && !this.timer) {
      this.timer = setTimeout(() => this.flush(), SAVE_MS);
      this.timer.unref();
    }
  }
}
