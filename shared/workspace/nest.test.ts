import { describe, expect, it } from 'bun:test';
import { nestLoops } from './nest';

describe('nest', () => {
  it('finds loops through the parent chain', () => {
    expect(nestLoops({ b: 'a' }, 'a', 'b')).toBe(true);
    expect(nestLoops({}, 'a', 'a')).toBe(true);
    expect(nestLoops({ b: 'a' }, 'c', 'b')).toBe(false);
  });
});
