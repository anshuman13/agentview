import { expect, it, vi } from 'bun:test';
import type { AgentSession } from '../session/session.js';
import { Approvals } from '../session/approvals.js';
import type { ClientMessage, ServerState } from '../../../shared/protocol.js';
import { command } from './commands.js';

it('starts a build once when its message is sent again with the same id', () => {
  const events = new Map<string, object>();
  const start = vi.fn((_text: string, _args: unknown, id: string) => void events.set(id, {}));
  const chat = { log: events, driver: { provider: 'codex' }, build: { start } } as unknown as AgentSession;
  const msg = { type: 'prompt', text: '/build fix the tests', id: '1' } as const;
  command(chat, msg);
  command(chat, msg);
  expect(start).toHaveBeenCalledTimes(1);
});

it('names the message it could not send', async () => {
  const unsent = vi.fn();
  const no = () => Promise.reject(new Error('the agent is gone'));
  const chat = { log: new Map(), prompt: no, queueNext: no, steer: no, unsent } as unknown as AgentSession;
  for (const type of ['prompt', 'queue', 'steer'] as const) command(chat, { type, text: 'hi', id: type });
  await Bun.sleep(0);
  expect(unsent.mock.calls).toEqual(['prompt', 'queue', 'steer'].map((id) => ['Not sent: the agent is gone', id]));
});

it('hands the agent a note with a refusal and a typed answer, and takes a refusal from a client without notes', async () => {
  const state = { pending: [] } as unknown as ServerState;
  const approvals = new Approvals(state, () => undefined);
  const chat = {
    approvals,
    answerPermission: approvals.answerPermission.bind(approvals),
  } as unknown as AgentSession;
  const reply = (tool: string, input: Record<string, unknown>, msg: object) => {
    const decision = approvals.ask(tool, input, { signal: new AbortController().signal });
    command(chat, { ...msg, id: state.pending[0].id } as ClientMessage);
    return decision;
  };
  const deny = { type: 'permission', allow: false };
  expect(await reply('Bash', {}, { ...deny, note: 'Use pnpm' })).toMatchObject({ behavior: 'deny', note: 'Use pnpm' });
  const plain = { behavior: 'deny', message: 'User denied this action in the Mekk UI.' };
  expect(await reply('Bash', {}, deny)).toEqual(plain as never);
  expect(await reply('Bash', {}, { ...deny, note: 7 })).toEqual(plain as never);
  const answers = { 'Which colour?': 'Teal, like the logo' };
  expect(await reply('AskUserQuestion', { questions: [] }, { type: 'answer', answers })).toMatchObject({
    behavior: 'allow',
    updatedInput: { answers },
  });
});
