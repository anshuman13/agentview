import { describe, expect, test } from 'bun:test';
import { changeRanges, stepChange } from './changeRanges';

const base = 'a\nb\nc\nd\ne';

describe('changeRanges', () => {
  test('several changes number their blocks in order; no change gives none', () => {
    expect(changeRanges(base, 'x\na\nb\nd\nE').map((r) => [r.kind, r.block])).toEqual([
      ['add', 0],
      ['delete', 1],
      ['modify', 2],
    ]);
    expect(changeRanges(base, base)).toEqual([]);
  });
});

describe('stepChange', () => {
  const ranges = changeRanges(base, 'x\na\nb\nd\nE');
  test('moves to the next and previous change and wraps', () => {
    expect(stepChange(ranges, 1, 1)?.from).toBe(3);
    expect(stepChange(ranges, 5, 1)?.from).toBe(1);
    expect(stepChange(ranges, 5, -1)?.from).toBe(3);
    expect(stepChange(ranges, 1, -1)?.from).toBe(5);
    expect(stepChange([], 1, 1)).toBeNull();
  });
});
