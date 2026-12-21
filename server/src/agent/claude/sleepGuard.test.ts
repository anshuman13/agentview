import { describe, expect, it } from 'bun:test';
import { longSleep } from './sleepGuard.js';

describe('longSleep', () => {
  it('refuses a long foreground sleep', () => {
    expect(longSleep('sleep 45; cat log')).toBe(true);
    expect(longSleep('cd /r && sleep 10')).toBe(true);
    expect(longSleep('sleep 1m')).toBe(true);
  });

  it('allows short sleeps, polling loops and background runs', () => {
    expect(longSleep('sleep 2; curl x')).toBe(false);
    expect(longSleep('until curl -sf x; do sleep 10; done')).toBe(false);
    expect(longSleep('for i in 1 2; do sleep 30; done; echo ok')).toBe(false);
    expect(longSleep('sleep 60', true)).toBe(false);
    expect(longSleep('echo sleep 60')).toBe(false);
  });

  it('refuses a long sleep after a loop has closed', () => {
    expect(longSleep('while x; do y; done; sleep 30')).toBe(true);
  });
});
