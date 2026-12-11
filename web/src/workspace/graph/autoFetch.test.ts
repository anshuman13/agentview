import { describe, expect, test } from 'bun:test';
import { AUTO_FETCH_MS, due } from './autoFetch';

describe('due', () => {
  const now = 1_000_000_000;
  test('fires when never fetched or the last fetch is 5 minutes old', () => {
    expect(due(undefined, now, false, false)).toBe(true);
    expect(due(now - AUTO_FETCH_MS, now, false, false)).toBe(true);
    expect(due(now - AUTO_FETCH_MS + 1, now, false, false)).toBe(false);
  });
  test('waits while a git action runs and stops after a failure', () => {
    expect(due(undefined, now, true, false)).toBe(false);
    expect(due(undefined, now, false, true)).toBe(false);
  });
});
