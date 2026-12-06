import { describe, expect, it } from 'bun:test';
import { limitReset } from './limitText.js';

describe('limitReset', () => {
  const now = new Date(2026, 11, 6, 12, 0).getTime();

  it('reads the clock time of a session limit', () => {
    expect(limitReset("You've hit your session limit · resets 1:50pm (Europe/Oslo)", now)).toBe(
      new Date(2026, 11, 6, 13, 50).getTime() + 60_000,
    );
  });

  it('reads the date of a weekly or model limit', () => {
    const at = new Date(2026, 11, 9, 17, 0).getTime() + 60_000;
    expect(limitReset("You've hit your weekly limit · resets Dec 9, 5pm (Europe/Oslo)", now)).toBe(at);
    expect(limitReset("You've hit your Opus limit · resets Dec 9 at 5pm", now)).toBe(at);
    expect(limitReset("You've hit your weekly limit · resets Jan 2, 9:30am", now)).toBe(
      new Date(2027, 0, 2, 9, 30).getTime() + 60_000,
    );
  });
});
