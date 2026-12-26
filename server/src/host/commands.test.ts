import { expect, it, vi } from 'bun:test';
import type { AgentSession } from '../session/session.js';
import { Approvals } from '../session/approvals.js';
import type { ClientMessage, ServerState } from '../../../shared/protocol.js';
import { APPROVE } from '../../../shared/build/build.js';
import { Runs } from '../session/build/runs.js';
import { unsentOn } from '../session/build/specComments.js';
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

it('allows what can not be undone only once it was read in its chat, and denies it from anywhere', async () => {
  const state = { pending: [] } as unknown as ServerState;
  const task = { pending: [] } as unknown as ServerState;
  const [approvals, helper] = [state, task].map((s) => new Approvals(s, () => undefined));
  const chat = { approvals, answerPermission: approvals.answerPermission.bind(approvals) } as unknown as AgentSession;
  // A build task asks in the chat too.
  const ask = () => {
    const decision = helper.ask('Bash', { command: 'rm -r old' }, { signal: new AbortController().signal });
    approvals.share(task.pending[0], helper);
    return decision;
  };
  const reply = (msg: object) => command(chat, { type: 'permission', id: task.pending[0].id, ...msg } as ClientMessage);
  const allowed = ask();
  expect(() => reply({ allow: true })).toThrow('Open the chat and read it to the end first');
  expect(() => reply({ allow: true, always: true })).toThrow('Open the chat');
  expect(task.pending).toHaveLength(1);
  reply({ allow: true, read: true });
  expect(await allowed).toMatchObject({ behavior: 'allow' });
  approvals.unshare(state.pending[0].id);
  const denied = ask();
  reply({ allow: false });
  expect(await denied).toMatchObject({ behavior: 'deny' });
});

it('keeps comments on a spec until they are sent as one message', async () => {
  const runs = new Runs();
  const spec = 'specs/shops.md';
  const init = { kind: 'build', sessionId: 's', chatId: 'c', title: 't', what: 'w', cwd: '/w/app' } as const;
  const id = runs.start({ ...init, spec });
  runs.update(id, { state: 'paused', why: APPROVE });
  const sent: string[] = [];
  let works = false;
  const queueNext = async (text: string) => {
    if (!works) throw new Error('the agent is gone');
    sent.push(text);
  };
  const chat = { id: 'c', runs, state: { session: {} }, queueNext } as unknown as AgentSession;
  const comments = [{ about: 'It lists all shops.', text: 'Only the open ones' }];
  const waits = 'Build all waits until your comment is sent or removed';
  await command(chat, { type: 'comments', run: id, comments });
  expect(runs.get(id)).toMatchObject({ comments, waits });
  // Another chat cannot start that spec past them either.
  expect(unsentOn(runs, '/w/app', spec)).toBe(waits);
  expect(unsentOn(runs, '/w/app', 'specs/other.md')).toBeUndefined();

  await expect(command(chat, { type: 'comments', run: id, send: true }) as Promise<unknown>).rejects.toThrow('gone');
  expect(runs.get(id)?.waits).toBe(waits);
  works = true;
  await command(chat, { type: 'comments', run: id, send: true });
  await command(chat, { type: 'comments', run: id, send: true });
  expect(sent).toEqual([`Comments on ${spec}:\n\n> It lists all shops.\nOnly the open ones`]);
  expect(runs.get(id)?.waits).toBeUndefined();
  expect(unsentOn(runs, '/w/app', spec)).toBeUndefined();
});
