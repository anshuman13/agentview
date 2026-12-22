import path from 'node:path';
import type { AgentHost } from '../types.js';
import { finishedEvents, planEvents, reasoningEvent, startedEvents } from './events.js';
import { storeCall } from '../../usage/calls.js';
import { addUsage, limitUntil, turnCall, turnTokens } from './usage.js';
import { passingFailure } from '../passing.js';
import { LiveText } from '../liveText.js';
import { CodexCollab } from './collab.js';
import type { ChatEvent } from '../../../../shared/protocol.js';
import type {
  FileUpdateChange,
  ReasoningDeltaNotification,
  ThreadItem,
  TokenUsage,
  TokenUsageBreakdown,
  Turn,
  TurnPlanUpdatedNotification,
} from './protocol.js';

type Sink = Pick<
  AgentHost,
  | 'cwd'
  | 'state'
  | 'limit'
  | 'pushEvent'
  | 'emit'
  | 'system'
  | 'setSession'
  | 'turnResult'
  | 'compacted'
  | 'noteFile'
  | 'captureEdit'
  | 'agentOf'
>;

// Turns the app-server's notifications into chat events: assistant text streams in, commands, file changes and MCP calls become tool steps.
export class CodexStream {
  private text: LiveText;
  private lastText = '';
  private context = 0;
  private compactedTurn: string | null = null;
  private plans = 0;
  // The turn's tokens so far, and the thread's running total that tells a new request from a repeated report.
  private tokens: TokenUsageBreakdown | null = null;
  private total = -1;
  private threadId: string | null = null;
  // Reasoning text streamed so far per item, summary and raw kept apart so the summary wins.
  private summaries = new Map<string, string>();
  private raw = new Map<string, string>();
  // The files each file change item announced, for its approval card.
  readonly files = new Map<string, FileUpdateChange[]>();
  private collab: CodexCollab;

  constructor(
    private host: Sink,
    private postCompact: () => Promise<number | null> = async () => null,
  ) {
    this.text = new LiveText(host);
    this.collab = new CodexCollab(host);
  }

  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC params differ per method; each handler reads its method's own fields with optional chaining
  handle(method: string, params: any) {
    if (method === 'thread/started') return this.collab.threadStarted(params.thread);
    if (this.collab.isChild(params?.threadId)) return this.child(method, params);
    switch (method) {
      case 'item/started':
        return this.started(params.item);
      case 'item/agentMessage/delta':
        return this.text.delta(params.itemId, params.delta);
      case 'item/reasoning/summaryTextDelta':
        return this.append(this.summaries, params);
      case 'item/reasoning/textDelta':
        return this.append(this.raw, params);
      case 'item/completed':
        return this.completed(params.item, params.turnId);
      case 'turn/completed':
        return this.turnDone(params.turn);
      case 'turn/plan/updated':
        return this.plan(params);
      case 'thread/tokenUsage/updated':
        return this.usage(params.threadId, params.tokenUsage);
      case 'thread/compacted':
        return this.compacted(params.turnId);
      case 'error':
        return params.willRetry ? undefined : this.failed(params.error);
    }
  }

  private failed(error: { message: string; codexErrorInfo?: unknown }) {
    this.host.system(`Codex: ${error.message}`, true);
    if (error.codexErrorInfo === 'usageLimitExceeded') this.host.limit(limitUntil(this.host.state.session.usage));
  }

  end() {
    this.text.end();
    this.files.clear();
    this.summaries.clear();
    this.raw.clear();
  }

  runningTurn(toolUseId: string) {
    return this.collab.runningTurn(toolUseId);
  }

  // A sub-agent thread's items become steps under its Agent step; its turns, text deltas and usage are not the chat's.
  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC params differ per method; each handler reads its method's own fields with optional chaining
  private child(method: string, p: any) {
    const push = (ev: ChatEvent) => this.collab.step(p.threadId, ev);
    if (method === 'turn/started') this.collab.turn(p.threadId, p.turn?.id ?? null);
    else if (method === 'turn/completed') {
      this.collab.turn(p.threadId, null);
      this.collab.turnEnded(p.threadId, p.turn?.status ?? 'completed', Date.now());
    } else if (method === 'item/started' && p.item.type === 'subAgentActivity')
      this.collab.activity(p.item, Date.now(), p.threadId);
    else if (method === 'item/started') this.started(p.item, push);
    else if (method === 'item/completed' && p.item.type === 'agentMessage')
      push({ id: p.item.id, kind: 'assistant', text: p.item.text, streaming: false, at: Date.now() });
    else if (method === 'item/completed' && p.item.type !== 'reasoning' && p.item.type !== 'contextCompaction')
      this.done(p.item, push);
  }

  private started(item: ThreadItem, push = (ev: ChatEvent) => this.host.pushEvent(ev)) {
    if (item.type === 'collabAgentToolCall') return this.collab.started(item, Date.now());
    if (item.type === 'subAgentActivity') return this.collab.activity(item, Date.now());
    if (item.type === 'fileChange') {
      this.files.set(item.id, item.changes);
      for (const c of item.changes) this.host.captureEdit(this.abs(c.path));
    }
    for (const ev of startedEvents(item, Date.now())) push(ev);
  }

  private completed(item: ThreadItem, turnId: string) {
    if (item.type === 'agentMessage') return this.message(item.id, item.text);
    if (item.type === 'contextCompaction') return this.compacted(turnId);
    if (item.type === 'reasoning') return this.reasoning(item);
    this.done(item, (ev) => this.host.pushEvent(ev));
  }

  private done(item: ThreadItem, push: (ev: ChatEvent) => void) {
    if (item.type === 'collabAgentToolCall') return this.collab.completed(item, Date.now());
    if (item.type === 'subAgentActivity') return;
    for (const ev of finishedEvents(item, Date.now())) push(ev);
    if (item.type === 'fileChange') this.files.delete(item.id);
    if (item.type === 'fileChange' && item.status === 'completed')
      for (const c of item.changes) this.host.noteFile(path.relative(this.host.cwd, this.abs(c.path)), 'tool');
  }

  private append(buf: Map<string, string>, p: ReasoningDeltaNotification) {
    buf.set(p.itemId, (buf.get(p.itemId) ?? '') + p.delta);
  }

  private reasoning(item: Extract<ThreadItem, { type: 'reasoning' }>) {
    const ev = reasoningEvent(item, Date.now(), this.summaries.get(item.id) || this.raw.get(item.id));
    this.summaries.delete(item.id);
    this.raw.delete(item.id);
    if (ev) this.host.pushEvent(ev);
  }

  private plan(p: TurnPlanUpdatedNotification) {
    for (const ev of planEvents(p.turnId, this.plans++, p.plan, Date.now())) this.host.pushEvent(ev);
  }

  private usage(threadId: string, u: TokenUsage) {
    this.threadId = threadId;
    if (u.total.totalTokens !== this.total) this.tokens = addUsage(this.tokens, u.last);
    this.total = u.total.totalTokens;
    // Codex reports a last of 0 right after a compaction; the compaction already set the context.
    if (u.last.totalTokens) this.context = u.last.totalTokens;
    this.host.setSession({ context: this.context || null, contextWindow: u.modelContextWindow });
  }

  private async compacted(turnId: string) {
    if (this.compactedTurn === turnId) return;
    this.compactedTurn = turnId;
    const pre = this.context;
    const post = await this.postCompact().catch(() => null);
    if (post) this.context = post;
    this.host.compacted(pre, post);
  }

  private abs(file: string) {
    return path.resolve(this.host.cwd, file);
  }

  private message(id: string, text: string) {
    this.lastText = text;
    if (!this.text.finish(id, text))
      this.host.pushEvent({ id, kind: 'assistant', text, streaming: false, at: Date.now() });
  }

  private turnDone(turn: Turn) {
    this.end();
    const ok = turn.status === 'completed';
    const text = ok ? this.lastText : (turn.error?.message ?? `Turn ended: ${turn.status}`);
    this.lastText = '';
    const passing = turn.status === 'failed' ? codexPassing(turn.error?.codexErrorInfo) : undefined;
    const model = this.host.state.session.model ?? null;
    if (this.tokens) storeCall(turnCall(turn.id, this.threadId, model, this.tokens));
    const tokens = this.tokens ? turnTokens(model ?? '', this.tokens) : undefined;
    this.tokens = null;
    this.host.turnResult({
      id: `${turn.id}:result`,
      ok,
      text,
      ...(tokens && { tokens }),
      isError: turn.status === 'failed',
      ...(passing && { passing }),
    });
  }
}

const PASSING: Record<string, number | null> = {
  serverOverloaded: 503,
  internalServerError: 500,
  httpConnectionFailed: null,
  responseStreamConnectionFailed: null,
  responseStreamDisconnected: null,
  responseTooManyFailedAttempts: null,
};

// An error kind is a word, or an object with the kind as its key and the HTTP status inside.
export function codexPassing(info: unknown) {
  const [kind, detail] = typeof info === 'string' ? [info, null] : (Object.entries(info ?? {})[0] ?? ['', null]);
  if (!(kind in PASSING)) return undefined;
  const status = (detail as { httpStatusCode?: number | null } | null)?.httpStatusCode;
  return passingFailure(status ?? PASSING[kind]);
}
