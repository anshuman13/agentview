import { describe, expect, it } from 'bun:test';
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { replyUuid } from './forkAt.js';

const msg = (uuid: string, type: 'user' | 'assistant', text: string) =>
  ({ uuid, type, message: { content: [{ type: 'text', text }] } }) as unknown as SessionMessage;
const msgs = [
  msg('u1', 'user', 'hi'),
  msg('a1', 'assistant', 'Same'),
  msg('u2', 'user', 'again'),
  msg('a2', 'assistant', 'Same\n'),
];

describe('replyUuid', () => {
  it('finds a streamed reply by its text and by how many later ones say the same', () => {
    expect(replyUuid(msgs, { id: 'random', text: ' Same ', later: 0 })).toBe('a2');
    expect(replyUuid(msgs, { id: 'random', text: 'Same', later: 1 })).toBe('a1');
    expect(replyUuid(msgs, { id: 'random', text: 'hi', later: 0 })).toBeNull();
  });
});
