import { describe, expect, it } from 'bun:test';
import { LISTS, pausedText, scanNowLabel, scanText } from './nav';

describe('done check scan line', () => {
  const ok = new Date().setHours(9, 1, 0, 0);
  it('shows counts after a run', () => {
    expect(scanText({ scan: 'donecheck:work', ok, counts: { checked: 40, closed: 3 } })).toEqual({
      text: 'Done check (work) 09:01 · 40 checked, 3 closed',
      bad: false,
    });
    expect(scanText({ scan: 'donecheck:personal', ok, counts: { checked: 2, closed: 1 } })).toEqual({
      text: 'Done check (personal) 09:01 · 2 checked, 1 closed',
      bad: false,
    });
  });
  it('turns red on failure', () => {
    expect(
      scanText({ scan: 'donecheck:work', ok: ok - 1000, failed: ok, error: 'Haiku did not save the done check' }),
    ).toEqual({ text: 'Done check (work) 09:01 failed: Haiku did not save the done check', bad: true });
  });
  it('names it when paused', () => {
    const until = new Date().setHours(23, 0, 0, 0);
    expect(pausedText([{ scan: 'donecheck', reason: 'usage limit', until }], until - 1000)).toBe(
      'Done check scans paused: usage limit until 23:00',
    );
  });
});

describe('scan now button', () => {
  it('reads Check now on done check lines and Scan now on Slack and Gmail', () => {
    expect(scanNowLabel({ scan: 'donecheck:work' }, false)).toBe('Check now');
    expect(scanNowLabel({ scan: 'donecheck:personal' }, true)).toBe('Checking');
    expect(scanNowLabel({ scan: 'slack' }, false)).toBe('Scan now');
    expect(scanNowLabel({ scan: 'gmail', missing: true }, false)).toBeNull();
    expect(scanNowLabel({ scan: 'calendar' }, false)).toBeNull();
  });
});

describe('nav lists', () => {
  it('lists the four places, then Planning with only Board', () => {
    const ids = LISTS.filter((l) => !l.hidden).map((l) => l.id);
    expect(ids).toEqual(['today', 'tasks', 'meetings', 'wiki', 'board']);
  });
});
