import { describe, expect, it } from 'bun:test';
import { allClearText, slots, when } from './time';

describe('snooze text', () => {
  it('shows the clock time and flags quiet hours on relative options', async () => {
    const { snoozeText, snoozes } = await import('../../AskBar');
    const now = new Date(2026, 9, 26, 16, 30);
    const [hour, three] = snoozes(now);
    expect(snoozeText(hour, now)).toBe('In 1 hour · 17:30 · reminder 08:00');
    expect(snoozeText(three, new Date(2026, 9, 26, 10, 0))).toBe('In 3 hours · 13:00');
    expect(snoozeText({ label: 'Tomorrow', at: () => 0 }, now)).toBe('Tomorrow');
  });
});

describe('time slots', () => {
  it('names morning and evening slots and offers only those still ahead today', () => {
    const now = new Date(2026, 9, 26, 12, 0);
    expect(slots(now).map((s) => s.label)).toEqual([
      'This evening',
      'Tomorrow morning',
      'Tomorrow evening',
      'Next week',
    ]);
    expect(when(new Date(2026, 9, 26, 19).getTime(), now.getTime())).toBe('this evening');
    expect(when(new Date(2026, 9, 27, 9).getTime(), now.getTime())).toBe('tomorrow morning');
    expect(when(new Date(2026, 9, 27, 14, 30).getTime(), now.getTime())).toBe('tomorrow 14:30');
  });
});

describe('all clear text', () => {
  const now = new Date(2026, 11, 4, 10, 0).getTime();
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  it('names the first meeting that starts after now', () => {
    const standup = { starts_at: at(4, 14), title: 'Standup' };
    const review = { starts_at: at(4, 16), title: 'Review' };
    expect(allClearText([standup, review], now)).toBe('All clear. Next: 14:00 Standup');
    expect(allClearText([review, standup], now)).toBe('All clear. Next: 14:00 Standup');
  });
  it('skips a running meeting, names an untitled one and says All clear when none is left', () => {
    expect(
      allClearText(
        [
          { starts_at: at(4, 9, 30), title: 'Sync' },
          { starts_at: at(5, 11), title: 'Plan' },
        ],
        now,
      ),
    ).toBe('All clear. Next: tomorrow 11:00 Plan');
    expect(allClearText([{ starts_at: at(4, 14), title: null as unknown as string }], now)).toBe(
      'All clear. Next: 14:00 Untitled',
    );
    expect(allClearText([{ starts_at: at(4, 14), title: '  ' }], now)).toBe('All clear. Next: 14:00 Untitled');
    expect(allClearText([{ starts_at: at(4, 9), title: 'Done' }], now)).toBe('All clear');
    expect(allClearText([], now)).toBe('All clear');
  });
  it('names a meeting by its clock time, never morning or evening', () => {
    expect(allClearText([{ starts_at: at(5, 9), title: 'Standup' }], now)).toBe(
      'All clear. Next: tomorrow 09:00 Standup',
    );
    expect(allClearText([{ starts_at: at(4, 18), title: 'Review' }], now)).toBe('All clear. Next: 18:00 Review');
    const wd = new Date(at(7, 9)).toLocaleDateString([], { weekday: 'short' });
    expect(allClearText([{ starts_at: at(7, 9), title: 'Plan' }], now)).toBe(`All clear. Next: ${wd} 09:00 Plan`);
  });
});
