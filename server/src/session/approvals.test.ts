import { afterEach, describe, expect, it, vi } from 'bun:test';
import { Approvals } from './approvals.js';
import { AgentSession } from './session.js';
import type { AgentDriver } from '../agent/types.js';
import type { ChatRun, ServerMessage, ServerState } from '../../../shared/protocol.js';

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
    const plain = { behavior: 'deny' as const, message: 'User denied this action in the AgentView UI.' };
    expect(await answer()).toEqual(plain);
    expect(await answer('  ')).toEqual(plain);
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
  const MIN = 60_000;

  function open(run: Partial<ChatRun>) {
    vi.useFakeTimers({ now: Date.now() });
    const chat = new AgentSession('/tmp', () => ({ capabilities: {}, accounts: () => [] }) as unknown as AgentDriver);
    chat.runs.start({ kind: 'build', sessionId: '', chatId: chat.id, title: '', what: '', ...run });
    const settled = vi.fn();
    const ask = (tool: string, input: Record<string, unknown>) =>
      void chat.canUseTool(tool, input, { signal: new AbortController().signal }).then(settled);
    const pass = async (minutes: number) => {
      vi.advanceTimersByTime(minutes * MIN);
      await Promise.resolve();
      await Promise.resolve();
    };
    return { chat, run: () => chat.runs.buildFor(chat.id), ask, pass, settled };
  }

  it('is refused after 30 minutes in a build without approval, never allowed', async () => {
    const { chat, run, ask, pass, settled } = open({ auto: true });
    ask('Bash', { command: 'ls', description: 'List files' });
    ask('AskUserQuestion', { questions: [{ question: 'Which colour?', header: '', options: [], multiSelect: false }] });
    await pass(29);
    expect(settled).not.toHaveBeenCalled();
    await pass(1);
    expect(settled.mock.calls.map(([d]) => d.behavior)).toEqual(['deny', 'deny']);
    expect(settled.mock.calls[0][0].message).toContain('Nobody answered within 30 minutes');
    expect(settled.mock.calls[0][0].message).toContain('Do not do the same thing another way');
    expect(chat.state.pending).toEqual([]);
    expect(run()?.unanswered?.map((u) => u.what)).toEqual(['List files', 'Which colour?']);
    expect(run()?.needsYou).toBe(false);
  });

  it('takes an answer at 29 minutes', async () => {
    const { chat, run, ask, pass, settled } = open({ auto: true });
    ask('Bash', { command: 'ls' });
    await pass(29);
    chat.answerPermission(chat.state.pending[0].id, true);
    await pass(5);
    expect(settled.mock.calls.map(([d]) => d.behavior)).toEqual(['allow']);
    expect(run()?.unanswered).toBeUndefined();
  });

  it('waits without limit in a build with approval', async () => {
    const { chat, ask, pass, settled } = open({});
    ask('Bash', { command: 'ls' });
    await pass(24 * 60);
    expect(settled).not.toHaveBeenCalled();
    expect(chat.state.pending).toHaveLength(1);
  });
});
