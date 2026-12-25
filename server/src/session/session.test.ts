import { describe, expect, it, vi } from 'bun:test';
import { BLOCKED } from '../../../shared/build/build.js';
import { ARCHIVED, READ_ONLY, type AgentSession } from './session.js';
import { command } from '../host/commands.js';
import { prFrom } from './build/pr.js';
import { busy } from '../host/restore/restore.js';
import { fireTime } from './wakeups.js';
import { Runs, WAITING } from './build/runs.js';
import type { ClaudeDriver } from '../agent/claude/driver.js';
import { claudeSession } from '../agent/claude/testSession.js';
import { historyFrom } from '../agent/claude/sessions/transcript.js';
import type { History } from '../agent/types.js';
import { BIG_BRO, type ChatEvent, type ServerMessage } from '../../../shared/protocol.js';
import { advanceTimersByTimeAsync } from '../../../testing.js';

// What a client does with an append message.
function appendTo(ev: ChatEvent, offset: number, text: string): ChatEvent | null {
  if (ev.kind !== 'assistant' || offset > ev.text.length) return null;
  const add = text.slice(ev.text.length - offset);
  return add ? { ...ev, text: ev.text + add } : null;
}

function fakeSession() {
  const s = claudeSession('/tmp/project');
  const interrupt = vi.fn(async (): Promise<void> => undefined);
  Object.assign(s.driver, { q: { interrupt } });
  const handle = (msg: unknown) => (s.driver as unknown as { handle: (m: unknown) => void }).handle(msg);
  // What the CLI reports about a message it was handed: queued, started, completed or cancelled.
  const report = (id: string, state: string) => {
    const { messages } = (s.driver as unknown as { handed: { messages: Map<string, { uuid: string }> } }).handed;
    handle({ type: 'command_lifecycle', command_uuid: messages.get(id)?.uuid, state });
  };
  const result = (uuid: string, subtype = 'success') =>
    handle({ type: 'result', subtype, uuid, result: 'done', total_cost_usd: 0, is_error: subtype !== 'success' });
  return { s, interrupt, result, handle, report };
}

function limitNotice(
  handle: (m: unknown) => void,
  text = "You've hit your session limit · resets 1:50am",
  error: string | null = 'rate_limit',
) {
  handle({
    type: 'assistant',
    parent_tool_use_id: null,
    ...(error && { error }),
    message: { content: [{ type: 'text', text }], usage: {} },
  });
  handle({ type: 'result', subtype: 'success', uuid: 'r1', result: text, total_cost_usd: 0, is_error: Boolean(error) });
}

describe('a chat whose folder is gone', () => {
  it('sends nothing and says it is read-only', () => {
    const { s } = fakeSession();
    const send = vi.spyOn(s.driver, 'send');
    s.setSession({ readOnly: true });
    s.sendPrompt('hi', 'm1');
    expect(send).not.toHaveBeenCalled();
    expect(s.state.events.at(-1)).toMatchObject({ kind: 'system', text: READ_ONLY, unsent: 'm1' });
  });
});

describe('an archived chat', () => {
  it('is read without its agent until it is restored', () => {
    const { s } = fakeSession();
    const start = vi.spyOn(s.driver, 'start');
    s.setSession({ readOnly: true, archived: {} });
    s.start();
    s.sendPrompt('hi', 'm1');
    expect(start).not.toHaveBeenCalled();
    expect(s.state.events.at(-1)).toMatchObject({ kind: 'system', text: ARCHIVED, unsent: 'm1' });
    s.setSession({ readOnly: false, archived: null });
    s.start();
    expect(start).toHaveBeenCalledOnce();
  });
});

describe('AgentSession turns', () => {
  it('steer interrupts a running turn and stays running for the steered prompt', async () => {
    const { s, interrupt, result } = fakeSession();
    s.sendPrompt('long task');
    await s.steer('change of plan');
    expect(interrupt).toHaveBeenCalledOnce();
    result('interrupted', 'error_during_execution');
    expect(s.state.session.running).toBe(true);
    result('r2');
    expect(s.state.session.running).toBe(false);
    expect(s.state.events.filter((e) => e.kind === 'user').map((e) => e.kind === 'user' && e.text)).toEqual([
      'long task',
      'change of plan',
    ]);
  });

  it('hands a queued message to Claude at the next step, or starts a turn for it', async () => {
    const { s, interrupt, result, handle, report } = fakeSession();
    const send = vi.spyOn(s.driver, 'send');
    s.sendPrompt('long task');
    await s.queueNext('also this', 'q1');
    expect(send).toHaveBeenLastCalledWith('also this', 'q1', 'next');
    expect(interrupt).not.toHaveBeenCalled();
    expect(s.state.events.at(-1)).toMatchObject({ id: 'q1', queued: true });
    s.pushEvent({ id: 't1', kind: 'tool_result', toolUseId: 'x', text: 'ok', isError: false, at: 0 });
    // Another command of the same step can still run, so the step's result alone does not mean it was read.
    expect(s.state.events.find((e) => e.id === 'q1')).toMatchObject({ queued: true });
    report('q1', 'started');
    expect(s.state.events.find((e) => e.id === 'q1')).toMatchObject({ queued: false });
    await s.queueNext('late one', 'q2');
    result('r1');
    expect(s.state.events.find((e) => e.id === 'q2')).toMatchObject({ queued: false });
    expect(s.state.session.running).toBe(false);
    const before = s.state.events.length;
    handle({ type: 'system', subtype: 'session_state_changed', state: 'running' });
    expect(s.state.session.running).toBe(true);
    expect(s.state.events.slice(before).some((e) => e.kind === 'system')).toBe(false);
    result('r2');
    expect(s.state.session.running).toBe(false);
  });

  it('goes on after one Deny, with the reason as the next message or without one', async () => {
    const { s, interrupt, result } = fakeSession();
    const send = vi.spyOn(s.driver, 'send');
    s.sendPrompt('add texts');
    const deny = async () => {
      const decision = s.canUseTool('Bash', { command: 'bun add x' }, { signal: new AbortController().signal });
      command(s, { type: 'permission', id: s.state.pending[0].id, allow: false });
      expect(s.state.pending).toEqual([]);
      expect(await decision).toEqual({ behavior: 'deny', message: 'User denied this action in the Mekk UI.' });
      expect(s.state.session.running).toBe(true);
    };
    await deny();
    command(s, { type: 'queue', text: 'Use the package we have', id: 'why' });
    expect(send).toHaveBeenLastCalledWith('Use the package we have', 'why', 'next');
    const sent = send.mock.calls.length;
    await deny();
    expect(send).toHaveBeenCalledTimes(sent);
    expect(interrupt).not.toHaveBeenCalled();
    result('r1');
    expect(s.state.session.running).toBe(false);
  });

  it('a new helper count leaves a blocked build waiting for you', () => {
    const { s } = fakeSession();
    s.runs.start({
      kind: 'build',
      sessionId: 's',
      chatId: s.id,
      title: 'Build',
      what: 'x',
      spec: 'x.md',
      phase: 'task',
    });
    s.runs.update(s.runs.buildFor(s.id)?.id, { state: 'paused', why: BLOCKED });
    s.build.start('/build helpers 3', { auto: false, until: null, helpers: 3, spec: null, request: '' });
    expect(s.runs.buildFor(s.id)).toMatchObject({ state: 'paused', why: BLOCKED, setHelpers: 3 });
  });

  it('Stop takes back the messages the agent has not read, Send now leaves them with one that cannot give them back', async () => {
    const { s, interrupt } = fakeSession();
    Object.assign(s.driver, { takeBack: undefined });
    s.sendPrompt('long task');
    await s.queueNext('go now', 'q1');
    await s.sendNow('q1');
    expect(interrupt).toHaveBeenLastCalledWith({ cancelQueued: false });
    expect(s.state.events.some((e) => e.id === 'q1')).toBe(true);
    const { s: s2, interrupt: i2 } = fakeSession();
    s2.sendPrompt('long task');
    (s2.driver as unknown as { input: { clear(): void } }).input.clear();
    await s2.queueNext('never mind', 'q2');
    await s2.interrupt();
    expect(i2).toHaveBeenLastCalledWith({ cancelQueued: true });
    expect(s2.state.events.find((e) => e.id === 'q2')).toMatchObject({ queued: true });
  });

  // A session with one held message, h1, and one handed to Claude, m1; the CLI answers a take back with `cancelled`.
  const waitingTwo = async (cancelled: boolean) => {
    const f = fakeSession();
    const cancel = vi.fn(async (_uuid: string) => cancelled);
    Object.assign((f.s.driver as unknown as { q: object }).q, { cancelAsyncMessage: cancel });
    f.s.sendPrompt('long task');
    await f.s.prompt('later', 'h1');
    await f.s.queueNext('read at next step', 'm1');
    return { ...f, cancel, event: (id: string) => f.s.state.events.find((e) => e.id === id) };
  };

  it('unqueue takes back a held message, and one Claude was handed but has not read', async () => {
    const { s, cancel, report, event, result } = await waitingTwo(true);
    expect([event('h1'), event('m1')]).toMatchObject([{ removable: true }, { removable: true }]);
    expect(await s.unqueue('h1')).toBe(true);
    expect(cancel).not.toHaveBeenCalled();
    report('m1', 'queued');
    expect(await s.unqueue('m1')).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect([event('h1'), event('m1')]).toEqual([undefined, undefined]);
    result('r1');
    expect(s.queuedMessages).toEqual([]);
    expect(s.state.session.running).toBe(false);
  });

  it('unqueue leaves a message Claude read by then in the chat and marks it', async () => {
    const { s, report, event } = await waitingTwo(false);
    report('m1', 'queued');
    const answer = s.unqueue('m1');
    report('m1', 'started');
    expect(await answer).toBe(false);
    expect(event('m1')).toMatchObject({ queued: false, alreadyRead: true });
    expect(s.queuedMessages.map((m) => m.id)).toEqual(['h1']);
  });

  it('unqueue waits until the CLI has the message, whose earlier no does not mean it was read', async () => {
    const { s, cancel, report, event } = await waitingTwo(true);
    const answer = s.unqueue('m1');
    await Bun.sleep(1);
    expect(cancel).not.toHaveBeenCalled();
    report('m1', 'queued');
    expect(await answer).toBe(true);
    expect(event('m1')).toBeUndefined();
  });

  // What waits: the texts in the order they are read.
  const texts = (s: AgentSession) => s.queuedMessages.map((m) => m.text);
  const shown = (s: AgentSession) => s.state.events.flatMap((e) => (e.kind === 'user' && e.queued ? [e.text] : []));

  it('changes a held message where it stands', async () => {
    const { s } = await waitingTwo(true);
    await s.prompt('last', 'h2');
    await command(s, { type: 'change_queued', id: 'h1', text: 'later, but better' });
    expect(texts(s)).toEqual(['later, but better', 'read at next step', 'last']);
    expect(shown(s)).toEqual(texts(s));
  });

  it('changes a message Claude was handed, and hands it the later ones again so the order stays', async () => {
    const { s, cancel, report } = await waitingTwo(true);
    await s.queueNext('second', 'm2');
    await s.queueNext('third', 'm3');
    for (const id of ['m1', 'm2', 'm3']) report(id, 'queued');
    const send = vi.spyOn(s.driver, 'send');
    await command(s, { type: 'change_queued', id: 'm2', text: 'second, changed' });
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(send.mock.calls).toEqual([
      ['second, changed', 'm2', 'next'],
      ['third', 'm3', 'next'],
    ]);
    expect(texts(s)).toEqual(['later', 'read at next step', 'second, changed', 'third']);
    expect(shown(s)).toEqual(texts(s));
  });

  it('keeps the old words of a message that was read while you changed it, and says so', async () => {
    const { s, report, event } = await waitingTwo(false);
    report('m1', 'queued');
    const answer = s.waiting.change('m1', 'too late');
    report('m1', 'started');
    expect(await answer).toBe(false);
    expect(event('m1')).toMatchObject({ text: 'read at next step', queued: false, alreadyRead: true });
  });

  it('a change during a Stop lands in the message that then waits for you', async () => {
    const { s, report, event } = await waitingTwo(true);
    report('m1', 'queued');
    const answer = s.waiting.change('m1', 'changed');
    (s.driver as unknown as { input: { clear(): void } }).input.clear();
    await s.interrupt();
    expect(await answer).toBe(true);
    expect(event('m1')).toMatchObject({ text: 'changed', queued: true });
    expect(texts(s)).toEqual(['later', 'changed']);
  });

  it('removes 20 messages at once and brings them back where they were', async () => {
    const { s, report } = await waitingTwo(true);
    report('m1', 'queued');
    const ids = ['h1', 'm1', ...Array.from({ length: 18 }, (_, i) => `q${i}`)];
    for (const id of ids.slice(2)) await s.prompt(`text ${id}`, id);
    await s.prompt('stays', 'z');
    const before = texts(s);
    const inits: ServerMessage[] = [];
    s.onMessage((m) => void (m.type === 'init' && inits.push(m)));
    await command(s, { type: 'unqueue_all', ids });
    expect(texts(s)).toEqual(['stays']);
    expect(inits).toHaveLength(1);
    const send = vi.spyOn(s.driver, 'send');
    await command(s, { type: 'requeue', ids });
    expect(texts(s)).toEqual(before);
    expect(shown(s)).toEqual(before);
    expect(send.mock.calls).toEqual([['read at next step', 'm1', 'next']]);
    await expect(s.waiting.bringBack(ids)).rejects.toThrow('no longer');
  });

  it('Undo in a chat that rests leaves the messages waiting for Send now', async () => {
    const { s, result, report } = await waitingTwo(true);
    report('m1', 'queued');
    await s.waiting.removeAll(['h1', 'm1']);
    result('r1');
    expect(s.state.session.running).toBe(false);
    await s.waiting.bringBack(['h1', 'm1']);
    expect(texts(s)).toEqual(['later', 'read at next step']);
    expect(s.state.session).toMatchObject({ running: false, queueHeld: { until: null } });
    await s.sendNow('h1');
    expect(s.state.session.running).toBe(true);
  });

  it('unqueue during a Stop still takes the message back', async () => {
    const { s, report, event } = await waitingTwo(false);
    report('m1', 'queued');
    const answer = s.unqueue('m1');
    (s.driver as unknown as { input: { clear(): void } }).input.clear();
    await s.interrupt();
    expect(await answer).toBe(true);
    expect(event('m1')).toBeUndefined();
  });

  it('a message handed to an agent that cannot give it back is not removable and stays', async () => {
    const { s } = fakeSession();
    Object.assign(s.driver, { takeBack: undefined });
    s.sendPrompt('long task');
    await s.queueNext('read at next step', 'm1');
    expect(await s.unqueue('m1')).toBe(false);
    const ev = s.state.events.find((e) => e.id === 'm1');
    expect(ev).toMatchObject({ queued: true });
    expect(ev).not.toHaveProperty('removable');
  });

  it('Stop ends the process after 15 s when the interrupt request never answers', async () => {
    vi.useFakeTimers();
    try {
      const { s, interrupt } = fakeSession();
      interrupt.mockImplementation(() => new Promise<void>(() => undefined));
      const kill = vi.fn();
      Object.assign(s.driver, { kill });
      s.sendPrompt('long task');
      (s.driver as unknown as { input: { clear(): void } }).input.clear();
      void s.interrupt();
      await advanceTimersByTimeAsync(10);
      expect(interrupt).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(15_000);
      expect(kill).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Send now takes the message back from Claude and sends it once', async () => {
    const { s, interrupt, result, report } = fakeSession();
    const cancel = vi.fn(async () => true);
    Object.assign((s.driver as unknown as { q: object }).q, { cancelAsyncMessage: cancel });
    s.sendPrompt('long task');
    await s.queueNext('go now', 'q1');
    report('q1', 'queued');
    const send = vi.spyOn(s.driver, 'send');
    await s.sendNow('q1');
    expect(cancel).toHaveBeenCalledOnce();
    expect(interrupt).toHaveBeenCalledOnce();
    result('r1', 'error_during_execution');
    expect(send.mock.calls.map((c) => c[0])).toEqual(['go now']);
    const said = s.state.events.filter((e) => e.kind === 'user' && e.text === 'go now');
    expect(said).toHaveLength(1);
    expect(said[0]).not.toMatchObject({ queued: true });
    expect(s.state.session.running).toBe(true);
  });

  it('Send now leaves the turn alone when Claude read the message meanwhile', async () => {
    const { s, interrupt, report } = fakeSession();
    Object.assign((s.driver as unknown as { q: object }).q, { cancelAsyncMessage: async () => false });
    s.sendPrompt('long task');
    await s.queueNext('go now', 'q1');
    report('q1', 'queued');
    const send = vi.spyOn(s.driver, 'send');
    await s.sendNow('q1');
    expect(interrupt).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(s.state.events.find((e) => e.id === 'q1')).toMatchObject({ queued: false });
  });

  it('Send now sends the message again when the stop cancels it, with no error line', async () => {
    const { s, result } = fakeSession();
    Object.assign(s.driver, { takeBack: undefined });
    const send = vi.spyOn(s.driver, 'send');
    s.sendPrompt('long task');
    await s.queueNext('go now', 'q1');
    await s.sendNow('q1');
    send.mockClear();
    result('r1', 'error_during_execution');
    expect(send).toHaveBeenCalledWith('go now', 'q1');
    expect(s.state.events.filter((e) => e.kind === 'result').at(-1)).toMatchObject({ isError: false });
    expect(s.failed).toBe(false);
    expect(s.state.session.running).toBe(true);
    expect(s.state.events.at(-1)).toMatchObject({ id: 'q1', queued: false });
  });

  describe('an interrupted turn reads as a quiet stop', () => {
    const quiet = (s: AgentSession) => {
      expect(s.state.events.filter((e) => e.kind === 'result').at(-1)).toMatchObject({ isError: false, text: '' });
      expect(s.failed).toBe(false);
    };
    const ended = (extra: Record<string, unknown>) => ({
      type: 'result',
      subtype: 'error_during_execution',
      uuid: 'r1',
      errors: [],
      total_cost_usd: 0,
      is_error: true,
      ...extra,
    });

    it('after Stop', async () => {
      const { s, handle } = fakeSession();
      s.sendPrompt('long task');
      (s.driver as unknown as { input: { clear(): void } }).input.clear();
      await s.interrupt();
      handle(ended({}));
      quiet(s);
      expect(s.state.session.running).toBe(false);
    });

    it('says that you stopped it only after Stop, not after Send now, a steer, a stop of the server or a failure', async () => {
      const last = (s: AgentSession) => s.state.events.filter((e) => e.kind === 'result').at(-1);
      const working = () => {
        const f = fakeSession();
        f.s.sendPrompt('long task');
        (f.s.driver as unknown as { input: { clear(): void } }).input.clear();
        return f;
      };
      const stop = working();
      await stop.s.stop();
      stop.handle(ended({}));
      expect(last(stop.s)).toMatchObject({ isError: false, stopped: true });

      const now = working();
      Object.assign(now.s.driver, { takeBack: undefined });
      await now.s.queueNext('go now', 'q1');
      await now.s.sendNow('q1');
      now.handle(ended({}));

      const steer = working();
      await steer.s.steer('go now');
      steer.handle(ended({}));

      const server = working();
      await server.s.interrupt();
      server.handle(ended({}));

      const failed = working();
      failed.handle(ended({ errors: ['API Error: 500'] }));

      for (const { s } of [now, steer, server, failed]) {
        expect(last(s)).toBeDefined();
        expect(last(s)).not.toHaveProperty('stopped');
      }

      // The next turn starts without it.
      stop.s.sendPrompt('again');
      stop.result('r2', 'error_max_turns');
      expect(last(stop.s)).toMatchObject({ id: 'r2', isError: true });
      expect(last(stop.s)).not.toHaveProperty('stopped');
    });

    it('from terminal_reason', () => {
      for (const terminal_reason of ['aborted_tools', 'aborted_streaming']) {
        const { s, handle } = fakeSession();
        s.sendPrompt('long task');
        handle(ended({ terminal_reason }));
        quiet(s);
      }
    });

    it('but a real error_during_execution stays red', () => {
      const { s, handle } = fakeSession();
      s.sendPrompt('long task');
      handle(ended({ errors: ['API Error: 500'], terminal_reason: 'api_error' }));
      expect(s.state.events.filter((e) => e.kind === 'result').at(-1)).toMatchObject({
        isError: true,
        text: 'Turn ended: the Claude CLI failed: API Error: 500',
      });
      expect(s.failed).toBe(true);
    });

    it('and an interrupt while idle does not quiet the next turn', async () => {
      const { s, result } = fakeSession();
      await (s.driver as unknown as ClaudeDriver).interrupt();
      s.sendPrompt('go');
      result('r1', 'error_during_execution');
      expect(s.failed).toBe(true);
    });
  });

  it('Send now does not stop the turn that already read the message', async () => {
    const { s, handle, interrupt } = fakeSession();
    s.sendPrompt('long task');
    await s.queueNext('go now', 'q1');
    handle({ type: 'user', uuid: 'u1', parent_tool_use_id: null, message: { role: 'user', content: 'go now' } });
    await s.sendNow('q1');
    expect(interrupt).not.toHaveBeenCalled();
    expect(s.state.session.stopping).toBe(false);
    expect(s.state.events.find((e) => e.id === 'q1')).toMatchObject({ queued: false });
  });

  it('continues on the other account when a turn ends on a usage limit', async () => {
    const { s, handle } = fakeSession();
    const limitHit = vi.fn(() => 'alt' as const);
    Object.assign(s.driver, { limitHit, accounts: () => ['main', 'alt'] });
    s.sendPrompt('long task');
    limitNotice(handle);
    expect(limitHit).toHaveBeenCalledOnce();
    expect(s.state.session).toMatchObject({ account: 'alt', running: true });
    expect(s.state.events.at(-1)).toMatchObject({
      kind: 'user',
      text: expect.stringContaining('Continue where you stopped'),
    });
  });

  it('stops a turn that starts on extra usage and goes on under the other account', async () => {
    const { s, handle } = fakeSession();
    const limitHit = vi.fn(() => 'alt' as const);
    const interrupt = vi.fn(async (): Promise<void> => undefined);
    Object.assign(s.driver, { limitHit, interrupt, accounts: () => ['main', 'alt'] });
    s.sendPrompt('long task');
    handle({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', isUsingOverage: false } });
    expect(interrupt).not.toHaveBeenCalled();
    handle({
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', isUsingOverage: true, resetsAt: 1_900_000_000 },
    });
    expect(interrupt).toHaveBeenCalledOnce();
    handle({
      type: 'result',
      subtype: 'error_during_execution',
      uuid: 'r1',
      errors: [],
      total_cost_usd: 0,
      is_error: true,
    });
    expect(limitHit).toHaveBeenCalledWith(1_900_000_000_000);
    expect(s.state.session).toMatchObject({ account: 'alt', running: true });
  });

  it('takes no usage limit from a normal reply that mentions one', async () => {
    const { s, handle } = fakeSession();
    const limitHit = vi.fn(() => 'alt' as const);
    Object.assign(s.driver, { limitHit, accounts: () => ['main', 'alt'] });
    s.sendPrompt('check the API');
    limitNotice(handle, 'Your GitHub API rate limit resets at 14:30.', null);
    expect(limitHit).not.toHaveBeenCalled();
    expect(s.state.session).toMatchObject({ account: 'main', running: false });
  });

  it('waits for the reset when no other account has usage left', async () => {
    const { s, handle } = fakeSession();
    Object.assign(s.driver, { limitHit: vi.fn(() => null) });
    s.sendPrompt('long task');
    limitNotice(handle);
    expect(s.state.session).toMatchObject({ account: 'main', running: false });
    expect(s.state.events.at(-1)).toMatchObject({
      kind: 'system',
      text: expect.stringContaining('Claude Account 1 usage limit reached'),
    });
    Object.defineProperty(s.driver, 'provider', { value: 'codex' });
    s.usage.clear();
    s.sendPrompt('more');
    limitNotice(handle);
    expect(s.state.events.at(-1)).toMatchObject({
      kind: 'system',
      text: expect.stringContaining('Codex usage limit reached'),
    });
  });

  it('switches account only when idle and logged in', () => {
    const { s } = fakeSession();
    const setAccount = vi.fn();
    Object.assign(s.driver, { setAccount, accounts: () => ['main'] });
    s.setAccount('alt');
    expect(s.state.events.at(-1)).toMatchObject({
      kind: 'system',
      text: expect.stringContaining('That Claude account is not logged in'),
    });
    Object.assign(s.driver, { accounts: () => ['main', 'alt'] });
    s.sendPrompt('work');
    s.setAccount('alt');
    expect(s.state.events.at(-1)).toMatchObject({ kind: 'system', text: 'Stop Claude before switching account' });
    expect(setAccount).not.toHaveBeenCalled();
  });

  it('steer on a driver that joins turns sends the message into the running turn and shows it once', async () => {
    const { s, interrupt, result } = fakeSession();
    s.sendPrompt('long task');
    const send = vi.fn();
    Object.assign(s.driver, { joinsTurn: true, send });
    Object.defineProperty(s.driver, 'attached', { value: true });
    await s.steer('change of plan', 'm1');
    expect(interrupt).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith('change of plan', 'm1', 'next');
    expect(s.state.events.filter((e) => e.id === 'm1')).toMatchObject([{ kind: 'user', queued: true }]);
    s.taken('m1');
    expect(s.state.events.filter((e) => e.id === 'm1')).toMatchObject([{ kind: 'user', queued: false }]);
    expect(s.waiting.pending).toEqual([]);
    result('r1');
  });

  it('sends prompts queued during a turn one per turn, in the order typed', async () => {
    const { s, result } = fakeSession();
    const sent = () =>
      s.state.events.filter((e) => e.kind === 'user' && !e.queued).map((e) => e.kind === 'user' && e.text);
    const waiting = () =>
      s.state.events.filter((e) => e.kind === 'user' && e.queued).map((e) => e.kind === 'user' && e.text);
    s.sendPrompt('task');
    await s.prompt('A');
    await s.prompt('B');
    await s.prompt('C');
    expect(sent()).toEqual(['task']);
    expect(waiting()).toEqual(['A', 'B', 'C']);
    result('r1');
    expect(sent()).toEqual(['task', 'A']);
    expect(waiting()).toEqual(['B', 'C']);
    result('r2');
    result('r3');
    expect(sent()).toEqual(['task', 'A', 'B', 'C']);
    expect(waiting()).toEqual([]);
    expect(s.state.session.running).toBe(true);
    result('r4');
    expect(s.state.session.running).toBe(false);
  });
});

describe('waiting messages are kept', () => {
  const started = () => {
    const f = fakeSession();
    f.s.sendPrompt('task');
    (f.s.driver as unknown as { input: { clear(): void } }).input.clear();
    const send = vi.spyOn(f.s.driver, 'send');
    const sent = () => send.mock.calls.map((c) => c[0]);
    const waiting = () => f.s.state.events.flatMap((e) => (e.kind === 'user' && e.queued ? [e.text] : []));
    return { ...f, send, sent, waiting };
  };
  const limitedUntil = (s: AgentSession, reset: number) => {
    s.usage.reset = reset;
  };

  it('Stop keeps a held message and one Claude had not read, in order, and sends nothing', async () => {
    const { s, interrupt, result, send, sent, waiting } = started();
    await s.prompt('A', 'a');
    await s.queueNext('B', 'b');
    send.mockClear();
    await s.interrupt();
    result('r1', 'error_during_execution');
    expect(interrupt).toHaveBeenCalledWith({ cancelQueued: true });
    expect(s.state.session).toMatchObject({ running: false, queueHeld: { until: null } });
    expect(waiting()).toEqual(['A', 'B']);
    expect(s.queuedMessages.map((m) => m.id)).toEqual(['a', 'b']);
    expect(sent()).toEqual([]);
  });

  // The errors as the CLI reports them after its own retries, measured against a local API that fails.
  const failedTurn = (handle: (m: unknown) => void, error: string, status: number | null) => {
    const text = 'API Error';
    handle({
      type: 'assistant',
      parent_tool_use_id: null,
      error,
      message: { content: [{ type: 'text', text }], usage: {} },
    });
    handle({ type: 'result', subtype: 'success', uuid: 'r1', result: text, is_error: true, api_error_status: status });
  };
  const building = (s: AgentSession) =>
    s.runs.start({ kind: 'build', sessionId: '', chatId: s.id, title: '', what: '', spec: 'x.md', phase: 'task' });

  it('a build that waits to retry keeps them, sends nothing and is not shown as failed', async () => {
    for (const [error, status, why] of [
      ['server_error', null, 'connection failed'],
      ['server_error', 500, 'server error'],
      ['server_error', 529, 'the provider is overloaded'],
    ] as const) {
      const { s, handle, sent, waiting } = started();
      building(s);
      await s.prompt('A', 'a');
      failedTurn(handle, error, status);
      expect(s.runs.buildFor(s.id)?.why).toMatch(new RegExp(`^Retrying at \\d\\d:\\d\\d, ${why}$`));
      expect(s.failed).toBe(false);
      expect(s.state.session.running).toBe(false);
      expect(waiting()).toEqual(['A']);
      expect(sent()).toEqual([]);
      s.build.control('stop');
    }
  });

  const PAUSED = { state: 'paused', why: 'Paused by you' };

  it('Stop in a build pauses it, keeps them and sends nothing', async () => {
    const { s, interrupt, result, sent, waiting } = started();
    building(s);
    await s.prompt('A', 'a');
    command(s, { type: 'interrupt' });
    expect(s.runs.buildFor(s.id)).toMatchObject(PAUSED);
    expect(interrupt).toHaveBeenCalledTimes(1);
    result('r1', 'error_during_execution');
    await Bun.sleep(20);
    expect(s.runs.buildFor(s.id)).toMatchObject(PAUSED);
    expect(s.state.session).toMatchObject({ running: false, queueHeld: { until: null } });
    expect(waiting()).toEqual(['A']);
    expect(sent()).toEqual([]);
  });

  it('a typed pause stops the turn and is not sent to the agent', async () => {
    for (const type of ['prompt', 'queue', 'steer'] as const) {
      const { s, interrupt, result, sent, waiting } = started();
      building(s);
      await s.prompt('A', 'a');
      command(s, { type, text: 'Pause the build', id: 'p' });
      expect(s.runs.buildFor(s.id)).toMatchObject(PAUSED);
      expect(interrupt).toHaveBeenCalledTimes(1);
      result('r1', 'error_during_execution');
      await Bun.sleep(20);
      expect(waiting()).toEqual(['A']);
      expect(sent()).toEqual([]);
      expect(s.state.events.find((e) => e.id === 'p')).toMatchObject({ text: 'Pause the build' });
    }
  });

  it('a typed pause with more to say pauses the build and gets an answer', async () => {
    const { s, result, sent } = started();
    building(s);
    // The faked CLI cannot restart, and a build's CLI is already lean.
    Object.assign(s.driver, { setLean: undefined });
    command(s, { type: 'steer', text: 'Pause the build, what changed?', id: 'p' });
    expect(s.runs.buildFor(s.id)).toMatchObject(PAUSED);
    result('r1', 'error_during_execution');
    expect(sent()).toEqual(['Pause the build, what changed?']);
    result('r2');
    await Bun.sleep(20);
    expect(s.runs.buildFor(s.id)).toMatchObject(PAUSED);
    expect(sent()).toHaveLength(1);
  });

  it('a typed pause after this task lets the turn run', () => {
    const { s, interrupt, sent } = started();
    building(s);
    command(s, { type: 'queue', text: 'pause after this task', id: 'p' });
    expect(s.runs.buildFor(s.id)).toMatchObject({ state: 'running', pausing: true });
    expect(interrupt).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it('a typed pause does not start a blocked build', () => {
    const s = fakeSession().s;
    building(s);
    s.runs.update(s.runs.buildFor(s.id)?.id, { state: 'paused', why: BLOCKED });
    command(s, { type: 'prompt', text: 'pause', id: 'p' });
    expect(s.runs.buildFor(s.id)).toMatchObject(PAUSED);
    expect(s.state.session.running).toBe(false);
  });

  it('a message that mentions a pause, and "pause" without a build, go to the agent', async () => {
    const { s, interrupt, sent } = started();
    building(s);
    command(s, { type: 'queue', text: 'the pause button is too small', id: 'p' });
    expect(s.runs.buildFor(s.id)?.state).toBe('running');
    const plain = started();
    command(plain.s, { type: 'queue', text: 'pause', id: 'p' });
    expect(sent()).toEqual(['the pause button is too small']);
    expect(plain.sent()).toEqual(['pause']);
    expect(interrupt).not.toHaveBeenCalled();
    expect(plain.interrupt).not.toHaveBeenCalled();
  });

  it('messages held at a usage limit stay when the build is paused, also after the reset', async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    try {
      const { s, sent, waiting, result } = started();
      building(s);
      await s.prompt('A', 'a');
      limitedUntil(s, Date.now() + 60_000);
      result('r1');
      expect(s.runs.buildFor(s.id)?.why).toStartWith('Waiting for the 5-hour reset');
      command(s, { type: 'prompt', text: 'pause', id: 'p' });
      vi.advanceTimersByTime(3_600_000);
      expect(s.runs.buildFor(s.id)).toMatchObject(PAUSED);
      expect(waiting()).toEqual(['A']);
      expect(sent()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a build does not wait to retry a lost sign-in or a refused request', async () => {
    for (const [error, status] of [
      ['authentication_failed', 401],
      ['authentication_failed', null],
      ['unknown', 400],
    ] as const) {
      const { s, handle } = started();
      building(s);
      failedTurn(handle, error, status);
      for (let i = 0; i < 200 && s.runs.buildFor(s.id)?.state !== 'paused'; i++) await Bun.sleep(5);
      expect(s.runs.buildFor(s.id)).toMatchObject({ state: 'paused', why: 'The last turn failed' });
      expect(s.failed).toBe(true);
    }
  });

  it('Stop leaves a message Claude already read in the chat', async () => {
    const { s, handle, waiting } = started();
    await s.queueNext('B', 'b');
    handle({ type: 'user', uuid: 'u1', parent_tool_use_id: null, message: { role: 'user', content: 'B' } });
    await s.interrupt();
    expect(waiting()).toEqual([]);
    expect(s.state.events.some((e) => e.id === 'b')).toBe(true);
    expect(s.queuedMessages).toEqual([]);
  });

  it('after Stop a new message goes first and the rest follow a turn that ends well', async () => {
    const { s, result, sent } = started();
    await s.prompt('A');
    await s.prompt('B');
    await s.interrupt();
    await s.queueNext('typed while it stops');
    result('r1', 'error_during_execution');
    expect(sent()).toEqual(['typed while it stops']);
    result('r2');
    expect(sent()).toEqual(['typed while it stops', 'A']);
    result('r3');
    expect(sent()).toEqual(['typed while it stops', 'A', 'B']);
    expect(s.state.session.queueHeld).toBeNull();
  });

  it('a turn the agent starts by itself does not send what waits for you', async () => {
    const { s, result, handle, sent, waiting } = started();
    await s.prompt('A');
    await s.interrupt();
    result('r1', 'error_during_execution');
    handle({ type: 'system', subtype: 'session_state_changed', state: 'running' });
    result('r2');
    expect(sent()).toEqual([]);
    expect(waiting()).toEqual(['A']);
  });

  it('Send now sends one that waits, Remove takes the last one away and ends the wait', async () => {
    const { s, result, sent } = started();
    await s.prompt('A', 'a');
    await s.prompt('B', 'b');
    await s.interrupt();
    result('r1', 'error_during_execution');
    await s.sendNow('b');
    expect(sent()).toEqual(['B']);
    expect(await s.unqueue('a')).toBe(true);
    expect(s.state.session.queueHeld).toBeNull();
  });

  it('a failed turn sends none of them and takes back the one Claude had', async () => {
    const { s, interrupt, result, send, sent, waiting } = started();
    await s.prompt('A');
    await s.queueNext('B');
    send.mockClear();
    result('r1', 'error_max_turns');
    expect(s.state.session.running).toBe(false);
    expect(sent()).toEqual([]);
    expect(waiting()).toEqual(['A', 'B']);
    expect(interrupt).toHaveBeenCalledWith({ cancelQueued: true });
  });

  it('Retry after a failed turn sends its prompt, not a message that waits', async () => {
    const { s, result, send } = started();
    await s.prompt('A');
    result('r1', 'error_max_turns');
    send.mockClear();
    await s.retryLast();
    expect(send.mock.calls.map((c) => c[0])).toEqual(['task']);
  });

  it('a usage limit with a second account goes on there, then sends both', async () => {
    const { s, result, sent } = started();
    Object.assign(s.driver, { limitHit: () => 'alt', accounts: () => ['main', 'alt'] });
    await s.prompt('A');
    await s.prompt('B');
    limitedUntil(s, Date.now() + 3_600_000);
    result('r1', 'error_during_execution');
    result('r2');
    result('r3');
    expect(sent()).toEqual([expect.stringContaining('Continue where you stopped'), 'A', 'B']);
  });

  it('a usage limit without another account waits for the reset, then sends them', async () => {
    vi.useFakeTimers();
    try {
      const { s, result, sent, waiting } = started();
      Object.assign(s.driver, { limitHit: () => null });
      await s.prompt('A');
      await s.prompt('B');
      const reset = Date.now() + 3_600_000;
      limitedUntil(s, reset);
      result('r1', 'error_max_turns');
      expect(s.state.session.queueHeld).toEqual({ until: reset });
      vi.advanceTimersByTime(3_600_000);
      expect(sent()).toEqual([]);
      expect(waiting()).toEqual(['A', 'B']);
      vi.advanceTimersByTime(61_000);
      expect(sent()).toEqual(['A']);
      result('r2');
      expect(sent()).toEqual(['A', 'B']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a crash of the CLI sends none of them', async () => {
    const { s, sent, waiting } = started();
    await s.prompt('A');
    s.exited();
    expect(sent()).toEqual([]);
    expect(waiting()).toEqual(['A']);
  });

  it('a reload of the saved history keeps them in view', async () => {
    const { s, result, waiting } = started();
    await s.prompt('A');
    await s.interrupt();
    result('r1', 'error_during_execution');
    s.replaceHistory({ events: [] } as unknown as History);
    expect(waiting()).toEqual(['A']);
  });

  it('the saved queue has the held and the handed message, and a restore shows each once', async () => {
    const { s } = started();
    await s.prompt('A', 'a');
    await s.queueNext('B', 'b');
    const { s: back } = fakeSession();
    const send = vi.spyOn(back.driver, 'send');
    back.waiting.restore(s.queuedMessages, null);
    back.waiting.restore(s.queuedMessages, null);
    expect(back.state.events).toMatchObject([
      { id: 'a', text: 'A', queued: true },
      { id: 'b', text: 'B', queued: true },
    ]);
    expect(back.state.session.queueHeld).toEqual({ until: null });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('Fable approval', () => {
  const call = (s: AgentSession, subagent_type: string) =>
    (
      s.driver as unknown as {
        toolHooks: {
          beforeAgent: (
            i: unknown,
            sig: AbortSignal,
          ) => Promise<{ hookSpecificOutput: { permissionDecision: string } }>;
        };
      }
    ).toolHooks.beforeAgent(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'Agent',
        tool_input: { subagent_type, description: 'race condition', prompt: 'why?' },
        tool_use_id: 't1',
      },
      new AbortController().signal,
    );

  it('a steer denies a pending permission and goes on with the message', async () => {
    const { s, interrupt } = fakeSession();
    s.sendPrompt('work');
    const decision = call(s, BIG_BRO);
    expect(s.state.pending).toHaveLength(1);
    await s.steer('do this instead');
    expect(s.state.pending).toHaveLength(0);
    expect((await decision).hookSpecificOutput).toMatchObject({ permissionDecision: 'deny' });
    expect(interrupt).toHaveBeenCalled();
    expect(s.state.events.at(-1)).toMatchObject({ kind: 'user', text: 'do this instead', stopping: false });
  });
});

describe('how it answers, changed while it works', () => {
  it('has reached the agent before the next message', async () => {
    const { s, result } = fakeSession();
    const { q } = s.driver as unknown as { q: object };
    const told: unknown[] = [];
    Object.assign(q, {
      setPermissionMode: async (mode: string) => void told.push(mode),
      applyFlagSettings: async (flags: object) => void told.push(flags),
    });
    s.sendPrompt('first');
    await s.setPermissionMode('default');
    await s.setOutputStyle('Explanatory');
    s.setReview(true);
    result('r1');
    s.sendPrompt('second', 'm2');
    expect(told).toEqual(['default', { outputStyle: 'Explanatory' }]);
    const session = { permissionMode: 'default', outputStyle: 'Explanatory', review: true, running: true };
    expect(s.state.session).toMatchObject(session);
  });
});

describe('sub-chat links', () => {
  const init = (handle: (m: unknown) => void, id: string) =>
    handle({
      type: 'system',
      subtype: 'init',
      session_id: id,
      model: 'm',
      permissionMode: 'auto',
      apiKeySource: 'none',
      mcp_servers: [],
      tools: [],
    });
  const linked = (s: AgentSession) => {
    const calls: [string, string, string][] = [];
    s.onSubChat = (child, parent, via) => calls.push([child, parent, via]);
    return calls;
  };

  it('links each new session after a /clear to the one before, in order', () => {
    const { s, handle, result } = fakeSession();
    const calls = linked(s);
    init(handle, 'a');
    s.sendPrompt('/clear');
    init(handle, 'b');
    result('r1');
    init(handle, 'b');
    s.sendPrompt('/clear');
    init(handle, 'c');
    expect(calls).toEqual([
      ['b', 'a', 'clear'],
      ['c', 'b', 'clear'],
    ]);
  });
});

describe('tool hooks', () => {
  const hook = {
    hook_event_name: 'PostToolUse',
    session_id: 's',
    transcript_path: '',
    cwd: '',
    tool_name: 'Bash',
    tool_input: {},
    tool_response: '',
    tool_use_id: 't',
  } as never;

  it('reminds Claude to report progress after 8 tool calls without set_status', () => {
    const { s } = fakeSession();
    const text = () =>
      ((s.driver as ClaudeDriver).toolHooks.afterTool(hook) as { hookSpecificOutput?: { additionalContext?: string } })
        .hookSpecificOutput?.additionalContext;
    for (let i = 0; i < 7; i++) expect(text()).toBeUndefined();
    expect(text()).toContain('set_status');
    (s.driver as ClaudeDriver).toolHooks.afterTool({
      ...(hook as object),
      tool_name: 'mcp__agentview__set_status',
    } as never);
    for (let i = 0; i < 7; i++) expect(text()).toBeUndefined();
  });
});

describe('subagents', () => {
  const launched = 'Async agent launched successfully.\nagentId: a1';

  it('keeps a background agent running until its notification and tags its steps', () => {
    const { s, handle } = fakeSession();
    s.sendPrompt('survey');
    handle({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id: 'ag', name: 'Agent', input: { description: 'Survey' } }] },
    });
    handle({
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 'ag', content: launched }] },
    });
    handle({
      type: 'assistant',
      parent_tool_use_id: 'ag',
      message: { content: [{ type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'x' } }] },
    });
    handle({
      type: 'user',
      parent_tool_use_id: 'ag',
      message: { content: [{ type: 'tool_result', tool_use_id: 'g1', content: 'hit' }] },
    });
    expect(s.state.events.filter((e) => e.kind === 'tool_result' && e.toolUseId === 'ag')).toEqual([]);
    expect(s.state.events.filter((e) => 'parent' in e && e.parent === 'ag').map((e) => e.kind)).toEqual([
      'tool_use',
      'tool_result',
    ]);
    handle({
      type: 'system',
      subtype: 'task_notification',
      tool_use_id: 'ag',
      status: 'completed',
      summary: 'Found 3 docs',
      output_file: '',
    });
    expect(s.state.events.at(-1)).toMatchObject({
      kind: 'tool_result',
      toolUseId: 'ag',
      text: 'Found 3 docs',
      isError: false,
    });
  });

  it('keeps the full agent report and caps other tool results', () => {
    const { s, handle } = fakeSession();
    const long = 'x'.repeat(6000);
    handle({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'tool_use', id: 'ag', name: 'Agent', input: { description: 'Survey' } },
          { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } },
        ],
      },
    });
    handle({
      type: 'user',
      parent_tool_use_id: null,
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'ag',
            content: `${long}\nagentId: a1 (use SendMessage with to: 'a1')\n<usage>total_tokens: 5\ntool_uses: 1\nduration_ms: 9</usage>`,
          },
          { type: 'tool_result', tool_use_id: 'b1', content: long },
        ],
      },
    });
    const text = (id: string) =>
      (s.state.events.find((e) => e.kind === 'tool_result' && e.toolUseId === id) as { text: string }).text;
    expect(text('ag')).toBe(long);
    expect(text('b1')).toHaveLength(4000);
    expect(s.state.events.filter((e) => e.kind === 'tool_result' && e.cut)).toHaveLength(1);
    handle({
      type: 'system',
      subtype: 'task_notification',
      tool_use_id: 'ag',
      task_id: 'a1',
      status: 'completed',
      summary: 'Agent "Survey" completed',
      output_file: '',
    });
    expect(s.state.events.filter((e) => e.kind === 'tool_result' && e.toolUseId === 'ag')).toHaveLength(1);
  });

  it('stops an agent whose task is gone instead of leaving it running', async () => {
    const msg = (type: string, content: unknown) =>
      ({
        type,
        uuid: 'u1',
        session_id: 's',
        parent_tool_use_id: null,
        timestamp: '2026-10-15T10:00:00Z',
        message: { content },
      }) as never;
    const history = [
      msg('user', 'survey'),
      msg('assistant', [
        { type: 'tool_use', id: 'ag', name: 'Agent', input: { description: 'Survey', run_in_background: true } },
      ]),
      msg('user', [{ type: 'tool_result', tool_use_id: 'ag', content: launched }]),
    ];
    const s = claudeSession('/tmp/project');
    const apply = () =>
      s.replaceHistory(
        (s.driver as unknown as { history: (m: unknown[], subs: object) => History }).history(history, {}),
      );
    apply();
    const agent = () => s.state.events.find((e) => e.kind === 'agent');
    expect(agent()).toMatchObject({ status: 'running' });
    await s.stopTask('ag');
    expect(agent()).toMatchObject({ status: 'stopped' });
    expect(s.state.events.at(-1)).toMatchObject({ kind: 'tool_result', toolUseId: 'ag', stopped: true });
    apply();
    expect(agent()).toMatchObject({ status: 'stopped' });
  });

  it('marks a resumed background agent done when its hand-back arrives', () => {
    const msg = (type: string, content: unknown, ts: string) =>
      ({ type, uuid: 'u', session_id: 's', parent_tool_use_id: null, timestamp: ts, message: { content } }) as never;
    const { events } = historyFrom([
      msg('user', 'survey', '2026-10-15T10:00:00Z'),
      msg(
        'assistant',
        [
          {
            type: 'tool_use',
            id: 'ag',
            name: 'Agent',
            input: { description: 'Survey', prompt: 'Find docs', run_in_background: true },
          },
        ],
        '2026-10-15T10:00:01Z',
      ),
      msg(
        'user',
        [
          {
            type: 'tool_result',
            tool_use_id: 'ag',
            content: 'Async agent launched successfully.\nagentId: a1 (use SendMessage)',
          },
        ],
        '2026-10-15T10:00:02Z',
      ),
      msg(
        'user',
        '<task-notification>\n<task-id>a1</task-id>\n<status>stopped</status>\n<summary>cut off</summary>\n</task-notification>',
        '2026-10-15T10:01:00Z',
      ),
      msg(
        'assistant',
        [{ type: 'tool_use', id: 'sm', name: 'SendMessage', input: { to: 'a1', message: 'continue' } }],
        '2026-10-15T10:02:00Z',
      ),
      msg('user', [{ type: 'tool_result', tool_use_id: 'sm', content: 'Resuming agent a1' }], '2026-10-15T10:02:01Z'),
      msg(
        'user',
        '<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>sm</tool-use-id>\n<status>completed</status>\n<result>Report</result>\n</task-notification>',
        '2026-10-15T10:05:00Z',
      ),
    ]);
    expect(events.find((e) => e.kind === 'agent')).toMatchObject({
      toolUseId: 'ag',
      status: 'done',
      endedAt: Date.parse('2026-10-15T10:05:00Z'),
    });
  });

  it('rebuilds a long or handed-back report from history', () => {
    const msg = (type: string, content: unknown) =>
      ({
        type,
        uuid: 'u',
        session_id: 's',
        parent_tool_use_id: null,
        timestamp: '2026-10-15T10:00:00Z',
        message: { content },
      }) as never;
    const long = 'y'.repeat(6000);
    const { events } = historyFrom(
      [
        msg('user', 'survey'),
        msg('assistant', [
          { type: 'tool_use', id: 'ag', name: 'Agent', input: { description: 'Survey' } },
          { type: 'tool_use', id: 'fg', name: 'Agent', input: { description: 'Check' } },
        ]),
        msg('user', [
          { type: 'tool_result', tool_use_id: 'ag', content: launched },
          {
            type: 'tool_result',
            tool_use_id: 'fg',
            content:
              'delivered as a message\nagentId: a2 (use SendMessage)\n<usage>total_tokens: 5\ntool_uses: 1\nduration_ms: 9</usage>',
          },
        ]),
        msg(
          'user',
          `<task-notification>\n<tool-use-id>ag</tool-use-id>\n<status>completed</status>\n<result>${long}</result>\n</task-notification>`,
        ),
      ],
      {
        fg: [
          msg('assistant', [
            { type: 'tool_use', id: 'h1', name: 'SubagentHandback', input: { message: 'Handed back' } },
          ]),
        ],
      },
    );
    const report = (id: string) => events.find((e) => e.kind === 'tool_result' && e.toolUseId === id && !e.parent);
    expect(report('ag')).toMatchObject({ text: long });
    expect(report('fg')).toMatchObject({ text: 'Handed back' });
  });
});

describe('compacting', () => {
  it('a CLI exit while compacting lets the next message go out', async () => {
    const { s } = fakeSession();
    const priv = s.driver as unknown as { q: unknown; consume: () => Promise<void>; start: () => void };
    vi.spyOn(priv, 'start').mockImplementation(() => undefined);
    s.sendPrompt('/compact');
    priv.q = {
      async *[Symbol.asyncIterator]() {
        /* an input stream that ends at once */
      },
    };
    await priv.consume();
    expect(s.state.session.compacting).toBe(false);
    await s.steer('go on', 'm1');
    expect(s.state.events.find((e) => e.id === 'm1')).toMatchObject({ kind: 'user', text: 'go on' });
    expect(s.state.events.find((e) => e.id === 'm1')).not.toHaveProperty('queued', true);
    expect(s.state.session.running).toBe(true);
  });

  it('compacts automatically when a turn ends past 200k, once', () => {
    const { s, result } = fakeSession();
    const compact = vi.spyOn(s.driver, 'compact');
    s.sendPrompt('big task');
    s.state.session.context = 210_000;
    result('r1');
    expect(compact).toHaveBeenCalledOnce();
    expect(s.state.session.compacting).toBe(true);
    result('r2');
    expect(s.state.session.running).toBe(false);
  });

  it('sends a steer held while compacting once the compaction ends', async () => {
    const { s, handle } = fakeSession();
    vi.spyOn(s.driver, 'compact').mockImplementation(() => undefined);
    const send = vi.spyOn(s.driver, 'send');
    s.sendPrompt('/compact');
    await s.steer('after compact', 'm1');
    expect(send).not.toHaveBeenCalled();
    handle({
      type: 'system',
      subtype: 'compact_boundary',
      compact_metadata: { trigger: 'manual', pre_tokens: 295_000, post_tokens: 12_000 },
    });
    expect(send).toHaveBeenCalledWith('after compact', 'm1');
  });

  it('compacts at 80% of the context window when the agent reports one', () => {
    const { s, result } = fakeSession();
    const compact = vi.spyOn(s.driver, 'compact').mockImplementation(() => undefined);
    s.sendPrompt('big task');
    s.state.session.contextWindow = 100_000;
    s.state.session.context = 79_000;
    result('r1');
    expect(compact).not.toHaveBeenCalled();
    s.sendPrompt('more');
    s.state.session.context = 81_000;
    result('r2');
    expect(compact).toHaveBeenCalledOnce();
  });

  it('retries a failed auto-compact once the context grows 20k', () => {
    const { s, handle, result } = fakeSession();
    s.sendPrompt('big task');
    s.state.session.context = 210_000;
    result('r1');
    handle({
      type: 'system',
      subtype: 'status',
      status: null,
      compact_result: 'failed',
      compact_error: 'Prompt is too long',
    });
    result('rc');
    s.sendPrompt('more');
    s.state.session.context = 225_000;
    result('r2');
    expect(s.state.session.compacting).toBe(false);
    s.sendPrompt('more');
    s.state.session.context = 231_000;
    result('r3');
    expect(s.state.session.compacting).toBe(true);
  });
});

describe('fireTime', () => {
  const now = new Date(2026, 9, 17, 21, 41).getTime();
  it('reads a one-shot cron as a local time', () => {
    expect(fireTime('6 22 17 10 *', now)).toBe(new Date(2026, 9, 17, 22, 6).getTime());
  });
  it('rolls a past date into next year', () => {
    expect(fireTime('0 9 1 1 *', now)).toBe(new Date(2027, 0, 1, 9, 0).getTime());
  });
});

describe('blocked tools', () => {
  it('allows a rule once, marks every card for it and does not re-prompt', async () => {
    const { s } = fakeSession();
    const applyFlagSettings = vi.fn(async (): Promise<void> => undefined);
    Object.assign(s.driver, { q: { interrupt: vi.fn(), applyFlagSettings } });
    const priv = s as unknown as { blocked: (id: string, tool: string, reason: string) => void };
    const users = () => s.state.events.filter((e) => e.kind === 'user');
    const cards = () =>
      s.state.events.filter((e) => e.kind === 'blocked').map((e) => e.kind === 'blocked' && e.allowed);
    priv.blocked('t1', 'mcp__chrome__computer', 'not allowed');
    priv.blocked('t2', 'mcp__chrome__computer', 'not allowed');
    await s.allowBlocked('t1:blocked');
    await new Promise((r) => setTimeout(r, 0));
    expect(applyFlagSettings).toHaveBeenCalledOnce();
    expect(cards()).toEqual([true, true]);
    expect(users()).toHaveLength(1);
    priv.blocked('t3', 'mcp__chrome__computer', 'not allowed');
    await s.allowBlocked('t3:blocked');
    await new Promise((r) => setTimeout(r, 0));
    expect(applyFlagSettings).toHaveBeenCalledOnce();
    expect(cards()).toEqual([true, true, true]);
    expect(users()).toHaveLength(1);
  });

  it('offers the folder of a refused upload and adds only that folder', async () => {
    const { s } = fakeSession();
    const addDir = vi.fn(async (): Promise<void> => undefined);
    Object.assign(s.driver, { addDir });
    const refused = (file: string) =>
      `Cannot upload "${file}": only files this session is allowed to read can be uploaded.`;
    const use = (id: string, name: string) =>
      s.pushEvent({ id, kind: 'tool_use', name, summary: '', input: { paths: ['/files/in/a.pdf'] }, at: 1 });
    const cards = () => s.state.events.filter((e) => e.kind === 'blocked');
    use('t1', 'mcp__claude-in-chrome__file_upload');
    use('t2', 'mcp__other__read');
    s.uploadRefused('t1', refused('/etc/passwd'));
    s.uploadRefused('t2', refused('/files/in/a.pdf'));
    expect(cards()).toEqual([]);
    s.uploadRefused('t1', refused('/files/in/a.pdf'));
    expect(cards()).toMatchObject([{ dir: '/files/in', allowed: false }]);
    await s.allowBlocked('t1:blocked');
    expect(addDir.mock.calls as unknown[][]).toEqual([['/files/in']]);
    expect(s.state.session.dirs).toEqual(['/files/in']);
    expect(cards()).toMatchObject([{ allowed: true }]);
  });
});

describe('streaming', () => {
  it('sends only the text added per flush window, a client rebuilds it, and the full event on stop', async () => {
    const { s, handle } = fakeSession();
    const sent: ServerMessage[] = [];
    s.onMessage((m) => sent.push(JSON.parse(JSON.stringify(m))));
    const delta = (text: string) =>
      handle({
        type: 'stream_event',
        event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      });
    handle({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } });
    delta('Hel');
    delta('lo ');
    delta('wor');
    const events = () =>
      sent.flatMap((m) =>
        m.type === 'event' && m.event.kind === 'assistant' ? [[m.event.text, m.event.streaming]] : [],
      );
    const appends = () => sent.flatMap((m) => (m.type === 'append' ? [[m.offset, m.text]] : []));
    expect(events()).toEqual([['Hel', true]]);
    await new Promise((r) => setTimeout(r, 120));
    expect(appends()).toEqual([[3, 'lo wor']]);
    delta('ld');
    await new Promise((r) => setTimeout(r, 120));
    expect(appends()).toEqual([
      [3, 'lo wor'],
      [9, 'ld'],
    ]);
    const first = sent.find((m) => m.type === 'event' && m.event.kind === 'assistant');
    if (first?.type !== 'event') throw new Error('no assistant event sent');
    let client = first.event;
    for (const m of sent) if (m.type === 'append') client = appendTo(client, m.offset, m.text) ?? client;
    expect(client).toMatchObject({ text: 'Hello world', streaming: true });
    // A replayed append adds nothing; one past a gap is refused until the full event arrives.
    expect(appendTo(client, 3, 'lo wor')).toBeNull();
    expect(appendTo(client, 20, 'x')).toBeNull();
    handle({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 } });
    expect(events()).toEqual([
      ['Hel', true],
      ['Hello world', false],
    ]);
    expect(s.state.events.filter((e) => e.kind === 'assistant')).toHaveLength(1);
  });
});

describe('turns the CLI starts by itself', () => {
  it('marks a hand-back turn as running until its result', () => {
    const { s, result, handle } = fakeSession();
    expect(s.state.session.running).toBe(false);
    handle({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } });
    expect(s.state.session.running).toBe(true);
    expect(s.state.events.filter((e) => e.kind === 'system').map((e) => e.kind === 'system' && e.text)).toEqual([
      'Claude continued after a background task',
    ]);
    handle({
      type: 'stream_event',
      parent_tool_use_id: 'sub',
      event: { type: 'message_start', message: { id: 'm2' } },
    });
    result('r1');
    expect(s.state.session.running).toBe(false);
  });

  it('drops a dead query so the next prompt starts a fresh one', async () => {
    const { s } = fakeSession();
    const priv = s.driver as unknown as {
      q: unknown;
      input: { stream(): AsyncGenerator };
      consume: () => Promise<void>;
      start: () => void;
    };
    priv.q = {
      async *[Symbol.asyncIterator]() {
        /* an input stream that ends at once */
      },
    };
    const stale = priv.input.stream();
    s.sendPrompt('first');
    await priv.consume();
    expect(priv.q).toBeNull();
    expect((await stale.next()).done).toBe(true);
    expect(s.state.session.running).toBe(false);
    const start = vi.spyOn(priv, 'start').mockImplementation(() => undefined);
    s.sendPrompt('second');
    expect(start).toHaveBeenCalledOnce();
  });
});

describe('rewind files', () => {
  it('rewinds to the uuid the CLI echoed for the prompt, or the history id', async () => {
    const { s, result, handle } = fakeSession();
    const rewindFiles = vi.fn(
      async (): Promise<{ canRewind: boolean; error?: string; filesChanged: string[] }> => ({
        canRewind: true,
        filesChanged: ['/tmp/project/a.ts'],
      }),
    );
    Object.assign(s.driver, { q: { interrupt: vi.fn(), rewindFiles } });
    await s.prompt('fix it', 'ev1');
    handle({ type: 'user', uuid: 'u1', parent_tool_use_id: null, message: { role: 'user', content: 'fix it' } });
    await s.rewind('ev1');
    expect(s.state.events.at(-1)).toMatchObject({ kind: 'system', text: 'Stop the agent before rewinding files' });
    result('r1');
    await s.rewind('ev1');
    expect(rewindFiles).toHaveBeenCalledWith('u1');
    expect(s.state.events.at(-1)).toMatchObject({ kind: 'system', text: 'Rewound files to here · 1 file' });
    expect(s.state.recentFiles).toEqual(['a.ts']);
    await s.rewind('hist-uuid:3');
    expect(rewindFiles).toHaveBeenLastCalledWith('hist-uuid');
    rewindFiles.mockResolvedValueOnce({ canRewind: false, error: 'no checkpoint', filesChanged: [] });
    await s.rewind('ev1');
    expect(rewindFiles).toHaveBeenLastCalledWith('u1', { dryRun: true });
  });

  it('refuses to go back when the files that change cannot be listed', async () => {
    const { s } = fakeSession();
    const rewind = vi.spyOn(s.driver, 'rewind');
    const refused = async (why: string) => {
      rewind.mockClear();
      await s.rewind('ev1');
      expect(rewind.mock.calls).toEqual([['ev1', true]]);
      expect(s.state.events.at(-1)).toMatchObject({
        kind: 'system',
        text: `Can’t go back: it can’t be seen right now which files change (${why})`,
      });
    };
    rewind.mockResolvedValue({ canRewind: false, error: 'no checkpoint' });
    await refused('no checkpoint');
    rewind.mockResolvedValue({ canRewind: true });
    await refused('the agent gave no list');
    rewind.mockRejectedValue(new Error('closed'));
    await refused('closed');
  });

  it('goes back when no files changed', async () => {
    const { s } = fakeSession();
    const rewind = vi.spyOn(s.driver, 'rewind').mockResolvedValue({ canRewind: true, filesChanged: [] });
    expect(await s.rewindPreview('ev1')).toEqual({ files: [], insertions: 0, deletions: 0 });
    await s.rewind('ev1');
    expect(rewind).toHaveBeenLastCalledWith('ev1');
    expect(s.state.events.at(-1)).toMatchObject({ kind: 'system', text: 'Went back to here · no files changed' });
  });
});

describe('pull request link', () => {
  const create = {
    type: 'tool_use',
    id: 'gh1',
    name: 'Bash',
    input: { command: 'gh pr create --title "Fix" --body "x"' },
  };
  const made = {
    type: 'tool_result',
    tool_use_id: 'gh1',
    content: 'Creating pull request for a into main in o/r\n\nhttps://github.com/o/r/pull/42\n',
  };

  it('records the PR number a gh pr create printed, live and from history', async () => {
    const { s, handle } = fakeSession();
    await s.prompt('open a PR');
    handle({ type: 'assistant', parent_tool_use_id: null, message: { content: [create], usage: {} } });
    handle({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [made] } });
    expect(s.state.session.pr).toBe(42);
    const events: ChatEvent[] = [
      { id: 'gh1', kind: 'tool_use', name: 'Bash', input: create.input, summary: '', at: 1 },
      { id: 'r', kind: 'tool_result', toolUseId: 'gh1', text: made.content, isError: false, at: 2 },
    ];
    expect(prFrom(events)).toBe(42);
    expect(
      prFrom([{ id: 'x', kind: 'tool_result', toolUseId: 'other', text: made.content, isError: false, at: 2 }]),
    ).toBeNull();
  });
});

describe('event index', () => {
  const handle = (s: ReturnType<typeof fakeSession>['s'], msg: unknown) =>
    (s.driver as unknown as { handle: (m: unknown) => void }).handle(msg);
  const use = (s: ReturnType<typeof fakeSession>['s'], id: string, name = 'Read') =>
    handle(s, {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id, name, input: {} }] },
    });

  it('finds events pushed, after a trim, and agents patched in place', () => {
    const { s } = fakeSession();
    use(s, 'ag', 'Agent');
    expect(s.eventById('ag')).toMatchObject({ kind: 'tool_use' });
    expect(s.agentOf('ag')).toMatchObject({ status: 'running' });
    handle(s, {
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 'ag', content: 'ok' }] },
    });
    expect(s.agentOf('ag')).toMatchObject({ status: 'done' });
    expect(s.agentOf('ag')).toBe(s.state.events.find((e) => e.kind === 'agent'));
    for (let i = 0; i < 3600; i++) use(s, `t${i}`);
    expect(s.state.events.length).toBeLessThan(3600);
    expect(s.eventById('ag')).toBeUndefined();
    expect(s.agentOf('ag')).toBeUndefined();
    expect(s.eventById('t0')).toBeUndefined();
    expect(s.eventById('t3599')).toBe(s.state.events.at(-1));
    use(s, 't-new');
    expect(s.eventById('t-new')).toBe(s.state.events.at(-1));
  });
});

describe('event windows', () => {
  const filled = (n: number) => {
    const { s } = fakeSession();
    for (let i = 0; i < n; i++) s.state.events.push({ id: `e${i}`, kind: 'user', text: '', at: i });
    return s;
  };

  it('view cuts the tail with a count of the rest and leaves the state alone', () => {
    const s = filled(400);
    const v = s.view(150);
    expect(v.events).toHaveLength(150);
    expect(v.earlier).toBe(250);
    expect(v.events[0].id).toBe('e250');
    expect(s.state.events).toHaveLength(400);
    expect(s.view().events).toHaveLength(400);
    expect(s.view().earlier).toBeUndefined();
    const small = filled(100).view(150);
    expect(small.events).toHaveLength(100);
    expect(small.earlier).toBeUndefined();
  });

  it('before pages back from an event and clamps the limit', () => {
    const s = filled(800);
    const page = s.before('e250');
    expect(page.events.map((e) => e.id)).toEqual(s.state.events.slice(100, 250).map((e) => e.id));
    expect(page.earlier).toBe(100);
    expect(s.before('e250', 10).events).toHaveLength(10);
    expect(s.before('e799', 0).events).toHaveLength(1);
    expect(s.before('e799', 9999).events).toHaveLength(500);
    expect(s.before('e5')).toEqual({ events: s.state.events.slice(0, 5), earlier: 0 });
    expect(s.before('e0')).toEqual({ events: [], earlier: 0 });
    expect(() => s.before('gone')).toThrow();
  });
});

describe('restart resume', () => {
  const start = (handle: (m: unknown) => void, id: string, tool_use_id: string) =>
    handle({
      type: 'system',
      subtype: 'task_started',
      task_id: id,
      tool_use_id,
      task_type: 'local_bash',
      description: 'sleep 60',
    });

  it('lists a started background task until its notification, and busy follows it', () => {
    const { s, handle, result } = fakeSession();
    handle({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'sleep 60', run_in_background: true } },
        ],
      },
    });
    start(handle, 't1', 'tu1');
    result('r1');
    expect(s.driver.runningTasks?.()).toMatchObject([{ toolUseId: 'tu1', description: 'sleep 60' }]);
    expect(busy(s)).toBe(true);
    handle({
      type: 'system',
      subtype: 'task_notification',
      task_id: 't1',
      tool_use_id: 'tu1',
      status: 'completed',
      summary: 'done',
    });
    expect(s.driver.runningTasks?.()).toEqual([]);
    result('r2');
    expect(busy(s)).toBe(false);
  });

  it('resumeStopped adds one user event with the run id, and an untouched chat has none', () => {
    const { s } = fakeSession();
    const users = () => s.state.events.filter((e) => e.kind === 'user');
    expect(users()).toHaveLength(0);
    s.resumeStopped({
      midTurn: true,
      tasks: [{ description: 'build', tool: 'Workflow', runId: 'wf_abc', scriptPath: '/p/build.js' }],
    });
    expect(users()).toHaveLength(1);
    const text = users()[0].kind === 'user' ? users()[0].text : '';
    expect(text).toContain('wf_abc');
    expect(text).toContain('resumeFromRunId');
  });
});

describe('job runs', () => {
  const jobSession = () => {
    const f = fakeSession();
    f.s.runs = new Runs();
    const id = f.s.runs.start({
      kind: 'job',
      sessionId: '',
      chatId: f.s.id,
      title: 'Fix',
      what: 'Fix it',
      provider: 'claude',
      jobId: 'j1',
      branch: 'jobs/fix-1',
      repo: '/r',
      worktree: '/w',
      paseo: false,
    });
    return { ...f, runs: f.s.runs, id };
  };

  it('is paused as Needs you while a permission waits, and runs again once it is answered', () => {
    const { s, runs, id } = jobSession();
    s.links.waitingOnUser(true);
    expect(runs.get(id)).toMatchObject({ state: 'paused', why: WAITING, needsYou: true });
    s.links.waitingOnUser(false);
    expect(runs.get(id)).toMatchObject({ state: 'running', needsYou: false });
  });

  it('finds the run of a chat reopened by hand through its session, and relinks it', () => {
    const { s, runs, id, result } = jobSession();
    s.onJobTurn = vi.fn();
    runs.update(id, { chatId: 'old', sessionId: 'sess-x' });
    s.state.session.sessionId = 'sess-x';
    s.sendPrompt('go');
    result('r1');
    expect(s.onJobTurn).toHaveBeenCalledWith(id, false);
    expect(runs.get(id)?.chatId).toBe(s.id);
  });

  it('ends Failed when the CLI exits without a result', () => {
    const { s, runs, id } = jobSession();
    s.exited();
    expect(runs.get(id)).toMatchObject({
      state: 'done',
      why: 'exited',
      rounds: [{ outcome: 'failed', line: 'Claude exited' }],
    });
  });
});
