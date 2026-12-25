import { afterEach, describe, expect, it, vi } from 'bun:test';
import cases from '../../../shared/fixtures/ask-words.json' with { type: 'json' };
import { Approvals } from './approvals.js';
import { AgentSession } from './session.js';
import type { AgentDriver } from '../agent/types.js';
import type { ServerMessage, ServerState } from '../../../shared/protocol.js';

describe('Approvals', () => {
  const suggestions = [
    { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls' }], behavior: 'allow', destination: 'session' },
  ];

  function setup() {
    const state = { pending: [] } as unknown as ServerState;
    const sent: ServerMessage[] = [];
    const a = new Approvals(state, (m) => sent.push(m));
    const ask = (tool: string, input: Record<string, unknown>, opts: Partial<Parameters<Approvals['ask']>[2]> = {}) =>
      a.ask(tool, input, { signal: new AbortController().signal, ...opts });
    return { a, state, sent, ask };
  }

  it('an abort resolves as deny and clears the card', async () => {
    const { ask, state, sent } = setup();
    const ac = new AbortController();
    const decision = ask('Bash', { command: 'ls' }, { signal: ac.signal });
    expect(state.pending).toHaveLength(1);
    ac.abort();
    expect(await decision).toEqual({ behavior: 'deny', message: 'aborted' });
    expect(state.pending).toEqual([]);
    expect(sent.map((m) => m.type)).toEqual(['pending', 'resolved']);
  });

  it('always passes the suggested rules through, a plain allow does not', async () => {
    const { a, ask, state } = setup();
    const once = ask('Bash', { command: 'ls' }, { suggestions });
    expect(state.pending[0]).toMatchObject({ kind: 'permission', canAlwaysAllow: true });
    a.answerPermission(state.pending[0].id, true);
    expect(await once).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' }, updatedPermissions: undefined });
    const always = ask('Bash', { command: 'ls' }, { suggestions });
    a.answerPermission(state.pending[0].id, true, true);
    expect(await always).toMatchObject({ behavior: 'allow', updatedPermissions: suggestions });
  });

  it('gives the agent the reason typed with Deny, and the fixed text without one', async () => {
    const { a, ask, state } = setup();
    const answer = (note?: string) => {
      const decision = ask('ExitPlanMode', { plan: 'x' });
      a.answerPermission(state.pending[0].id, false, false, note);
      return decision;
    };
    expect(await answer(' Use pnpm ')).toEqual({
      behavior: 'deny',
      message: 'The user declined this and wrote: Use pnpm',
      note: 'Use pnpm',
    });
    const plain = { behavior: 'deny' as const, message: 'User denied this action in the Mekk UI.' };
    expect(await answer()).toEqual(plain);
    expect(await answer('  ')).toEqual(plain);
  });

  it('asks with the shared question, whatever title the agent gives a command', () => {
    for (const { request } of cases) {
      const { ask, state } = setup();
      ask(request.toolName, request.input, request.toolName === 'Bash' ? { title: 'Claude wants to run it' } : {});
      const { id, ...asked } = request;
      expect(state.pending[0]).toMatchObject(asked);
    }
  });

  it('marks a command that can not be undone, whatever the agent says about it', () => {
    const { ask, state } = setup();
    ask('Bash', { command: 'ls; rm -r a', description: 'List files' }, { title: 'List files' });
    ask('Bash', { command: 'ls', description: 'Deletes files: rm -r a' });
    const cantUndo = { parts: [{ at: 4, text: 'rm -r a' }], says: "This deletes files. It can't be undone." };
    expect(state.pending[0]).toMatchObject({ confirmFirst: true, cantUndo });
    expect(state.pending[1]).toMatchObject({ confirmFirst: undefined, cantUndo: undefined });
  });

  it('denyAll answers every open card', async () => {
    const { a, ask, state } = setup();
    const one = ask('Bash', { command: 'ls' });
    const two = ask('Read', { file_path: '/x' });
    a.denyAll('Session closed');
    expect(await Promise.all([one, two])).toEqual([
      { behavior: 'deny', message: 'Session closed' },
      { behavior: 'deny', message: 'Session closed' },
    ]);
    expect(state.pending).toEqual([]);
  });
});

describe('a request nobody answers', () => {
  afterEach(() => vi.useRealTimers());
  it.each([{ auto: true }, {}])('stays open for hours in a build with %o, and still takes an answer', async (run) => {
    vi.useFakeTimers({ now: Date.now() });
    const chat = new AgentSession('/tmp', () => ({ capabilities: {}, accounts: () => [] }) as unknown as AgentDriver);
    chat.runs.start({ kind: 'build', sessionId: '', chatId: chat.id, title: '', what: '', ...run });
    const settled = vi.fn();
    const decision = chat
      .canUseTool('Bash', { command: 'ls' }, { signal: new AbortController().signal })
      .then((d) => settled(d.behavior));
    vi.advanceTimersByTime(24 * 60 * 60_000);
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    expect(chat.state.pending).toHaveLength(1);
    chat.answerPermission(chat.state.pending[0].id, true);
    await decision;
    expect(settled).toHaveBeenCalledWith('allow');
  });
});

describe('how a chat goes on after a plan', () => {
  function planning(before: string, set: AgentDriver['setPermissionMode'] = () => Promise.resolve()) {
    const order: string[] = [];
    const driver = {
      provider: 'claude',
      capabilities: {},
      accounts: () => [],
      setPermissionMode: (mode: string) => set(mode).then(() => order.push(mode)),
    };
    const chat = new AgentSession('/tmp', () => driver as unknown as AgentDriver);
    chat.setSession({ permissionMode: before });
    chat.setSession({ permissionMode: 'plan' });
    const decision = chat.canUseTool('ExitPlanMode', { plan: 'x' }, { signal: new AbortController().signal });
    void decision.then((d) => order.push(d.behavior));
    const start = async (changes?: boolean) => {
      chat.answerPermission(chat.state.pending[0].id, true, false, undefined, false, changes);
      const { behavior } = await decision;
      return { behavior, mode: chat.state.session.permissionMode, order };
    };
    return { chat, start };
  }

  it.each([
    { before: 'auto', chosen: true, changes: true, mode: 'auto' },
    { before: 'auto', chosen: true, changes: false, mode: 'default' },
    { before: 'default', chosen: false, changes: true, mode: 'acceptEdits' },
    { before: 'default', chosen: false, changes: false, mode: 'default' },
    { before: 'acceptEdits', chosen: true, changes: true, mode: 'acceptEdits' },
    { before: 'dontAsk', chosen: false, changes: true, mode: 'acceptEdits' },
  ])('sets it before the plan starts: %o', async ({ before, chosen, changes, mode }) => {
    const { chat, start } = planning(before);
    expect(chat.state.pending[0]).toMatchObject({ changes: chosen });
    expect(await start(changes)).toEqual({ behavior: 'allow', mode, order: [mode, 'allow'] });
  });

  it('leaves it to the agent for an app that does not say', async () => {
    expect(await planning('auto').start()).toEqual({ behavior: 'allow', mode: 'plan', order: ['allow'] });
  });

  it('does not start when it could not be set', async () => {
    const { start } = planning('auto', () => Promise.reject(new Error('gone')));
    expect(await start(false)).toMatchObject({ behavior: 'deny', mode: 'plan' });
  });
});
