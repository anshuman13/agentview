import { expect, test } from 'bun:test';
import type { ChatRun } from '../../../shared/protocol.js';
import { isScripted } from './learnQueue.js';

type Chat = Parameters<typeof isScripted>[0];
const chat = (patch: { spawnedBy?: string; unattended?: boolean } = {}) =>
  ({
    id: 'c1',
    spawnedBy: patch.spawnedBy ?? null,
    driver: { unattended: patch.unattended ?? false },
    state: { session: { sessionId: 's1' } },
  }) as unknown as Chat;
const run = (patch: Partial<ChatRun>) => ({ chatId: 'other', sessionId: '', ...patch }) as ChatRun;

test('a chat that a run, a job or another chat writes in is scripted', () => {
  expect(isScripted(chat(), [])).toBe(false);
  expect(isScripted(chat(), [run({})])).toBe(false);
  expect(isScripted(chat({ spawnedBy: 's0' }), [])).toBe(true);
  expect(isScripted(chat({ unattended: true }), [])).toBe(true);
  expect(isScripted(chat(), [run({ chatId: 'c1', state: 'done' })])).toBe(true);
  expect(isScripted(chat(), [run({ sessionId: 's1' })])).toBe(true);
  expect(isScripted(chat(), [run({ tries: [{ n: 1, chatId: 'x', sessionId: 's1', branch: 'b' }] })])).toBe(true);
});
