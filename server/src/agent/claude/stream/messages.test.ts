import { describe, expect, it } from 'bun:test';
import type { Account, SessionInfo } from '../../../../../shared/protocol.js';
import type { AgentHost } from '../../types.js';
import type { Rewinds } from '../sessions/rewinds.js';
import { Messages } from './messages.js';
import type { AssistantMessage } from './sdkTypes.js';
import type { TaskTracker } from './taskTracker.js';

const refused = (account: Account | null) => {
  const notes: string[] = [];
  const state = { session: {} as SessionInfo };
  const host = {
    state,
    pushEvent: () => undefined,
    setSession: (p: Partial<SessionInfo>) => Object.assign(state.session, p),
    system: (text: string) => notes.push(text),
  } as unknown as AgentHost;
  const messages = new Messages(host, {} as TaskTracker, {} as Rewinds, () => account);
  messages.assistant({
    error: 'authentication_failed',
    message: { content: [{ type: 'text', text: 'Invalid API key' }], usage: {} },
  } as unknown as AssistantMessage);
  return notes;
};

describe('a refused login', () => {
  it('sends a Claude chat to /login', () => {
    expect(refused('main')[0]).toContain('Run claude, then /login');
  });

  it('sends an OpenRouter chat to its key in Settings', () => {
    expect(refused(null)).toEqual(['OpenRouter refused the key (Invalid API key); check it in Settings']);
  });
});
