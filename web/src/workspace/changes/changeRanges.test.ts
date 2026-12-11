import { describe, expect, test } from 'bun:test';
import { changeRanges, stepChange } from './changeRanges';

const base = 'a\nb\nc\nd\ne';
const pick = (content: string) =>
  changeRanges(base, content).map(({ kind, from, to, old, top }) => ({ kind, from, to, old, top }));

describe('changeRanges', () => {
  test('added lines at the start, middle and end', () => {
    expect(pick(`x\n${base}`)).toEqual([{ kind: 'add', from: 1, to: 1, old: [], top: undefined }]);
    expect(pick('a\nb\nx\ny\nc\nd\ne')).toEqual([{ kind: 'add', from: 3, to: 4, old: [], top: undefined }]);
    expect(pick(`${base}\nx`)).toEqual([{ kind: 'add', from: 6, to: 6, old: [], top: undefined }]);
  });

  test('modified lines at the start, middle and end', () => {
    expect(pick('A\nb\nc\nd\ne')).toEqual([{ kind: 'modify', from: 1, to: 1, old: ['a'], top: undefined }]);
    expect(pick('a\nB\nC\nX\nd\ne')).toEqual([{ kind: 'modify', from: 2, to: 4, old: ['b', 'c'], top: undefined }]);
    expect(pick('a\nb\nc\nd\nE')).toEqual([{ kind: 'modify', from: 5, to: 5, old: ['e'], top: undefined }]);
  });

  test('deleted lines at the start, middle and end', () => {
    expect(pick('c\nd\ne')).toEqual([{ kind: 'delete', from: 1, to: 1, old: ['a', 'b'], top: true }]);
    expect(pick('a\nb\ne')).toEqual([{ kind: 'delete', from: 2, to: 2, old: ['c', 'd'], top: undefined }]);
    expect(pick('a\nb\nc')).toEqual([{ kind: 'delete', from: 3, to: 3, old: ['d', 'e'], top: undefined }]);
  });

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
