import { describe, expect, it } from 'bun:test';
import { limitReset } from './limitText.js';

describe('limitReset', () => {
  const now = new Date(2026, 11, 6, 12, 0).getTime();

  const oslo = Date.UTC(2026, 11, 6, 11, 0);

  it('reads the clock time of a session limit', () => {
    expect(limitReset("You've hit your session limit · resets 1:50pm (Europe/Oslo)", oslo)).toBe(
      Date.UTC(2026, 11, 6, 12, 50) + 60_000,
    );
    expect(limitReset("You've hit your session limit · resets 1:50pm", now)).toBe(
      new Date(2026, 11, 6, 13, 50).getTime() + 60_000,
    );
  });

  it('reads the date of a weekly or model limit', () => {
    expect(limitReset("You've hit your weekly limit · resets Dec 9, 5pm (Europe/Oslo)", oslo)).toBe(
      Date.UTC(2026, 11, 9, 16, 0) + 60_000,
    );
    const at = new Date(2026, 11, 9, 17, 0).getTime() + 60_000;
    expect(limitReset("You've hit your Opus limit · resets Dec 9 at 5pm", now)).toBe(at);
    expect(limitReset("You've hit your weekly limit · resets Jan 2, 9:30am", now)).toBe(
      new Date(2027, 0, 2, 9, 30).getTime() + 60_000,
    );
  });

  it('reads the clock in the zone the notice names', () => {
    expect(limitReset("You've hit your session limit · resets 11pm (America/New_York)", oslo)).toBe(
      Date.UTC(2026, 11, 7, 4, 0) + 60_000,
    );
    expect(limitReset("You've hit your weekly limit · resets Dec 9, 5pm (America/New_York)", oslo)).toBe(
      Date.UTC(2026, 11, 9, 22, 0) + 60_000,
    );
  });

  it('falls back to local time for an unknown zone', () => {
    expect(limitReset("You've hit your session limit · resets 1:50pm (Mars/Olympus)", now)).toBe(
      new Date(2026, 11, 6, 13, 50).getTime() + 60_000,
    );
  });
});
