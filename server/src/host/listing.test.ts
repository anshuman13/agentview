import { expect, it } from 'bun:test';
import type { PendingRequest } from '../../../shared/protocol.js';
import type { AgentSession } from '../session/session.js';
import { holdsMessage } from './listing.js';

it('rings for a request, and not for one you put off', () => {
  const chat = { id: 'c1', approvals: { isShared: () => false } } as unknown as AgentSession;
  const request: PendingRequest = { id: 'q', kind: 'question', questions: [] };
  expect(holdsMessage(chat, { type: 'pending', request })).toBe(false);
  expect(holdsMessage(chat, { type: 'pending', request: { ...request, until: Date.now() + 1000 } })).toBe(true);
});
