import { describe, expect, test } from 'bun:test';
import { conflictBlocks, resolvedLines } from './conflictBlocks';

const text = [
  'a',
  '<<<<<<< HEAD',
  'mine',
  '=======',
  'theirs',
  '>>>>>>> topic',
  'b',
  '<<<<<<< HEAD',
  'mine 2',
  '||||||| base',
  'old',
  '=======',
  'theirs 2',
  'theirs 3',
  '>>>>>>> topic',
  '<<<<<<< HEAD',
  'never closed',
  '=======',
].join('\n');

describe('conflictBlocks', () => {
  test('finds two blocks, reads the diff3 base and ignores an unterminated block', () => {
    expect(conflictBlocks(text)).toEqual([
      { start: 2, base: null, sep: 4, end: 6 },
      { start: 8, base: 10, sep: 12, end: 15 },
    ]);
  });

  test('resolves to current, incoming or both halves, leaving out the base', () => {
    const lines = text.split('\n');
    const [, diff3] = conflictBlocks(text);
    expect(resolvedLines(lines, diff3, 'current')).toEqual(['mine 2']);
    expect(resolvedLines(lines, diff3, 'incoming')).toEqual(['theirs 2', 'theirs 3']);
    expect(resolvedLines(lines, diff3, 'both')).toEqual(['mine 2', 'theirs 2', 'theirs 3']);
  });
});
