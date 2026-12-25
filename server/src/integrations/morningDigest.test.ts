import { describe, expect, it, setSystemTime, vi } from 'bun:test';
import type { ChatRun } from '../../../shared/protocol.js';
import { morningDigest, startMorningDigest } from './morningDigest.js';

const run = (p: Partial<ChatRun>): ChatRun => ({
  id: 'r',
  kind: 'job',
  sessionId: 's',
  chatId: 'c',
  title: 'Chat',
  what: '',
  startedAt: 0,
  endedAt: null,
  state: 'running',
  why: '',
  round: 1,
  max: 0,
  nextAt: null,
  tokens: { model: 'gpt-6-luna', input: 0, cachedInput: 0, cacheWrite: 0, output: 2_468_000, reasoning: 0 },
  rounds: [],
  needsYou: false,
  ...p,
});
const round = (at: number, line: string) => ({ n: 1, at, outcome: 'progress' as const, line });

describe('morningDigest', () => {
  it('skips when no run moved since', () => {
    expect(morningDigest([run({ endedAt: 5, state: 'done', rounds: [round(5, 'x')] })], 10)).toBeNull();
  });

  it('lists what needs you first, longest wait first, with line and cost', () => {
    const d = morningDigest(
      [
        run({ title: 'A', rounds: [round(20, 'tests green')] }),
        run({ title: 'B', state: 'done', endedAt: 30, why: 'Goal met', rounds: [round(25, 'x')] }),
        run({ title: 'C', needsYou: true, rounds: [round(22, 'blocked on key')] }),
        run({ title: 'D', needsYou: true, rounds: [round(20, 'which one')] }),
      ],
      10,
    );
    expect(d?.title).toBe('Overnight: 4 runs, 2 need you');
    expect(d?.body).toBe(
      'D: which one, $1.23, needs you\nC: blocked on key, $1.23, needs you\nA: tests green, $1.23\nB: Goal met, $1.23',
    );
  });
});

it('sends the overnight summary as Finished, opening Sessions', () => {
  vi.useFakeTimers();
  try {
    setSystemTime(new Date(2026, 9, 28, 7, 59, 30));
    const send = vi.fn(async (..._: unknown[]) => true);
    startMorningDigest(() => [run({ rounds: [round(Date.now(), 'x')] })], undefined, send);
    vi.advanceTimersByTime(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.lastCall?.[5]).toEqual({ kind: 'finished', target: { type: 'view', id: 'sessions' } });
  } finally {
    setSystemTime();
    vi.useRealTimers();
  }
});
