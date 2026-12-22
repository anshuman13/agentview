import { expect, it, vi } from 'bun:test';
import type { AgentSession } from '../session/session.js';
import { command } from './commands.js';

it('starts a build once when its message is sent again with the same id', () => {
  const events = new Map<string, object>();
  const start = vi.fn((_text: string, _args: unknown, id: string) => void events.set(id, {}));
  const chat = { log: events, build: { start } } as unknown as AgentSession;
  const msg = { type: 'prompt', text: '/build fix the tests', id: '1' } as const;
  command(chat, msg);
  command(chat, msg);
  expect(start).toHaveBeenCalledTimes(1);
});
