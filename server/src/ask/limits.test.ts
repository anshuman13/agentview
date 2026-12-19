import { describe, expect, it } from 'bun:test';
import { askLimits } from './limits.js';

const MIN = 60_000;

describe('ask limits', () => {
  it('refuses a third concurrent ask at once', () => {
    const l = askLimits();
    expect(l.acquire(60, 0).ok).toBe(true);
    expect(l.acquire(60, 0).ok).toBe(true);
    expect(l.acquire(60, 0)).toEqual({ ok: false, error: 'Busy: 2 asks running' });
  });

  it('caps accepted asks per rolling hour and frees a slot after 60 minutes', () => {
    const l = askLimits();
    for (const at of [0, 10 * MIN, 20 * MIN]) {
      const s = l.acquire(3, at);
      if (s.ok) s.release();
    }
    expect(l.acquire(3, 30 * MIN)).toEqual({ ok: false, error: 'Limit: 3 asks per hour, next slot in 30 min' });
    expect(l.acquire(3, 60 * MIN).ok).toBe(true);
  });

  it('does not count rejected asks', () => {
    const l = askLimits();
    const a = l.acquire(3, 0);
    const b = l.acquire(3, 0);
    expect(l.acquire(3, 0).ok).toBe(false);
    if (a.ok) a.release();
    if (b.ok) b.release();
    expect(l.acquire(3, 0).ok).toBe(true);
  });

  it('frees the concurrent slot on release after an error, once', () => {
    const l = askLimits();
    const a = l.acquire(60, 0);
    l.acquire(60, 0);
    try {
      throw new Error('runner failed');
    } catch {
      if (a.ok) {
        a.release();
        a.release();
      }
    }
    expect(l.acquire(60, 0).ok).toBe(true);
    expect(l.acquire(60, 0).ok).toBe(false);
  });
});
