import { describe, expect, it } from 'bun:test';
import { parseTries } from './tries.js';

describe('tries', () => {
  it('parses a count of 2 to 4 and the prompt', () => {
    expect(parseTries('/tries 3 fix the\nlogin bug')).toEqual({ n: 3, prompt: 'fix the\nlogin bug' });
    expect(parseTries('/tries 5 x')).toBe('usage');
    expect(parseTries('/tries')).toBe('usage');
    expect(parseTries('/triesx 2 a')).toBeNull();
    expect(parseTries('fix it')).toBeNull();
  });
});
