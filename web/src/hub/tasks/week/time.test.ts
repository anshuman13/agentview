import { describe, expect, it } from 'bun:test';
import { allClearText } from './time';

describe('all clear text', () => {
  const now = new Date(2026, 11, 4, 10, 0).getTime();
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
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
});
