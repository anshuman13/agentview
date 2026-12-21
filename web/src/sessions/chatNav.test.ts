import { describe, expect, it } from 'bun:test';
import { nextUnread, stepChat } from './chatNav';

describe('stepChat', () => {
  const ids = ['a', 'b', 'c'];
  it('steps and wraps both ways', () => {
    expect(stepChat(ids, 'a', 1)).toBe('b');
    expect(stepChat(ids, 'c', 1)).toBe('a');
    expect(stepChat(ids, 'c', -1)).toBe('b');
    expect(stepChat(ids, 'a', -1)).toBe('c');
  });
});

describe('nextUnread', () => {
  it('picks the next unread chat, or null when none but the viewed one', () => {
    expect(nextUnread([], 'a', 1)).toBeNull();
    expect(nextUnread(['a'], 'a', 1)).toBeNull();
    expect(nextUnread(['b'], 'a', -1)).toBe('b');
    expect(nextUnread(['b', 'c'], 'a', 1)).toBe('b');
    expect(nextUnread(['b', 'c'], 'b', 1)).toBe('c');
    expect(nextUnread(['b', 'c'], 'a', -1)).toBe('c');
  });
});
