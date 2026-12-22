import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'bun:test';
import type { ChatEvent, ServerMessage } from '../../../../shared/protocol.js';
import { postCompact, rolloutParts } from './context.js';
import { historyEvents, splitDiff } from './events.js';
import type { ThreadItem } from './protocol.js';
import { CodexStream, codexPassing } from './stream.js';

// Notifications as `codex app-server` writes them, one per line.
const lines = readFileSync(new URL('./fixtures/turn.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l) as { method: string; params: any });

function run() {
  const events: ChatEvent[] = [];
  const emitted: ServerMessage[] = [];
  const noted: string[] = [];
  const captured: string[] = [];
  const results: unknown[] = [];
  const session: unknown[] = [];
  const limits: number[] = [];
  const stream = new CodexStream({
    cwd: '/tmp/proj',
    state: {
      session: {
        usage: { fiveHour: { pct: 100, resetsAt: 1_900_000_000_000 }, week: { pct: 40, resetsAt: 1_900_500_000_000 } },
      },
    } as never,
    limit: (until) => {
      limits.push(until);
      return false;
    },
    pushEvent: (ev) => void events.push(ev),
    emit: (m) => void emitted.push(m),
    system: () => undefined,
    setSession: (p: (typeof session)[number]) => void session.push(p),
    turnResult: (r) => void results.push(r),
    compacted: () => undefined,
    agentOf: () => undefined,
    noteFile: (rel) => void noted.push(rel),
    captureEdit: (f) => void captured.push(f),
  });
  for (const l of lines) stream.handle(l.method, l.params);
  return { events, emitted, noted, captured, results, session, limits, stream };
}

describe('usage limit', () => {
  it('reports the reset of the full window when the turn hits the plan limit', () => {
    const { stream, limits } = run();
    stream.handle('error', { willRetry: false, error: { message: 'limit', codexErrorInfo: 'usageLimitExceeded' } });
    expect(limits).toEqual([1_900_000_000_000]);
    stream.handle('error', { willRetry: false, error: { message: 'other', codexErrorInfo: 'other' } });
    expect(limits).toHaveLength(1);
  });
});

describe('historyEvents', () => {
  it('skips Plan-mode plan items, which carry no checklist', () => {
    const items = [{ type: 'plan', id: 'p1', text: '1. Read\n2. Write' }] as ThreadItem[];
    expect(
      historyEvents([{ id: 't', items, status: 'completed', startedAt: 1, error: null }], 0).map((e) => e.kind),
    ).toEqual(['result']);
  });
});

describe('CodexStream compaction', () => {
  const usage = (last: number, total: number) => ({
    threadId: 't1',
    turnId: 'turn1',
    tokenUsage: {
      total: {
        totalTokens: total,
        inputTokens: total,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningOutputTokens: 0,
      },
      last: { totalTokens: last, inputTokens: last, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 },
      modelContextWindow: 272000,
    },
  });

  it('passes the estimate after the compact and ignores the zero usage that follows', async () => {
    const parts = rolloutParts(
      readFileSync(new URL('./fixtures/rollout-compacted.jsonl', import.meta.url), 'utf8').split('\n'),
    );
    const post = postCompact(parts)!;
    const compacted: [number, number | null | undefined][] = [];
    const session: { context?: number | null }[] = [];
    const stream = new CodexStream(
      {
        cwd: '/tmp/proj',
        state: { session: {} } as never,
        setSession: (p: (typeof session)[number]) => void session.push(p),
        compacted: (pre: number, after: number | null) => void compacted.push([pre, after]),
      } as never,
      async () => post,
    );
    stream.handle('thread/tokenUsage/updated', usage(150000, 150000));
    stream.handle('thread/compacted', { threadId: 't1', turnId: 'turn1' });
    stream.handle('item/completed', {
      threadId: 't1',
      turnId: 'turn1',
      item: { type: 'contextCompaction', id: 'cc1' },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(compacted).toEqual([[150000, post]]);
    stream.handle('thread/tokenUsage/updated', usage(0, 150000));
    expect(session.at(-1)?.context).toBe(post);
  });
});

describe('splitDiff', () => {
  it('ignores the context lines and file headers', () => {
    expect(splitDiff('--- a\n+++ b\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n')).toEqual({ before: 'old', after: 'new' });
  });
});

describe('codexPassing', () => {
  it('names the failures that may pass by themselves', () => {
    expect(codexPassing('serverOverloaded')).toBe('the provider is overloaded');
    expect(codexPassing({ responseStreamDisconnected: { httpStatusCode: null } })).toBe('connection failed');
    expect(codexPassing({ httpConnectionFailed: { httpStatusCode: 502 } })).toBe('server error');
    for (const lasting of ['unauthorized', 'badRequest', { httpConnectionFailed: { httpStatusCode: 401 } }, null])
      expect(codexPassing(lasting)).toBeUndefined();
  });
});
