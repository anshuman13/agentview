import { describe, expect, it } from 'bun:test';
import { typeAhead } from './Menu';

describe('typeAhead', () => {
  const labels = ['Open', 'Skip', 'Snooze 1 hour', 'Snooze 1 day', 'Done'];

  it('moves to the next match after the current item', () => {
    expect(typeAhead(labels, 1, 's')).toBe(2);
    expect(typeAhead(labels, -1, 's')).toBe(1);
  });

  it('cycles on a repeated letter', () => {
    expect(typeAhead(labels, 2, 'ss')).toBe(3);
    expect(typeAhead(labels, 3, 'ss')).toBe(1);
  });
});
