import { describe, expect, test } from 'bun:test';
import { EMPTY_HOT_EXIT, isStale, parseHotExit, withBuffers } from './hotExit';

describe('hot exit store', () => {
  test('saves the unsaved buffers and restores them from the stored text', () => {
    const saved = withBuffers(EMPTY_HOT_EXIT, new Map([['c1\na.ts', { text: 'x', mtime: 5 }]]));
    const restored = parseHotExit(JSON.stringify(saved));
    expect(restored.buffers).toEqual({ 'c1\na.ts': { text: 'x', mtime: 5 } });
  });

  test('a buffer read at another disk mtime is stale', () => {
    expect(isStale({ text: 'x', mtime: 1 }, 2)).toBe(true);
    expect(isStale({ text: 'x', mtime: 2 }, 2)).toBe(false);
    expect(isStale({ text: 'x' }, 2)).toBe(false);
    expect(isStale(undefined, 2)).toBe(false);
  });
});
