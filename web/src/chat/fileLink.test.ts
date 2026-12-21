import { describe, expect, it } from 'bun:test';
import { fileChat } from './fileLink';

describe('file links', () => {
  it('reads through the link chat, the live chat holding its session, or the shown chat', () => {
    const from = { path: 'a.md', chat: 'c2', session: 's2' };
    expect(fileChat('a.md', from, [])).toBe('c2');
    expect(fileChat('a.md', from, [{ id: 'c9', sessionId: 's2' }])).toBe('c9');
    expect(fileChat('b.md', from, [{ id: 'c9', sessionId: 's2' }])).toBeUndefined();
    expect(fileChat('a.md', null, [])).toBeUndefined();
  });
});
