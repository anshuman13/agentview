import { describe, expect, it } from 'bun:test';
import type { HookInput } from '@anthropic-ai/claude-agent-sdk';
import { SUBAGENT_STEPS, ToolHooks } from './toolHooks.js';

const hooks = () => new ToolHooks({ state: { session: {} } } as never);
const context = (o: unknown) =>
  (o as { hookSpecificOutput?: { additionalContext?: string } }).hookSpecificOutput?.additionalContext;

describe('step reporting', () => {
  it('marks only subagent status calls', () => {
    const pre = (agent_id?: string) =>
      ({
        hook_event_name: 'PreToolUse',
        tool_name: 'mcp__agentview__set_status',
        tool_input: { text: 't' },
        ...(agent_id && { agent_id }),
      }) as unknown as HookInput;
    expect(hooks().beforeStatus(pre())).toEqual({});
    expect(
      (hooks().beforeStatus(pre('a1')) as { hookSpecificOutput: { updatedInput: unknown } }).hookSpecificOutput
        .updatedInput,
    ).toEqual({ text: 't', agent: 'a1' });
  });

  it('runs a foreground subagent in the background', async () => {
    const pre = (tool_input: Record<string, unknown>) =>
      ({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input }) as unknown as HookInput;
    const signal = new AbortController().signal;
    const out = await hooks().beforeAgent(pre({ prompt: 'p', run_in_background: false }), signal);
    expect((out as { hookSpecificOutput: { updatedInput: unknown } }).hookSpecificOutput.updatedInput).toEqual({
      prompt: 'p',
      run_in_background: true,
    });
    expect(await hooks().beforeAgent(pre({ prompt: 'p' }), signal)).toEqual({});
  });

  it('asks subagents for steps except Fable', () => {
    const start = (agent_type: string) =>
      ({ hook_event_name: 'SubagentStart', agent_id: 'a', agent_type }) as unknown as HookInput;
    expect(context(hooks().onSubagentStart(start('general-purpose')))).toBe(SUBAGENT_STEPS);
    expect(hooks().onSubagentStart(start('big-bro'))).toEqual({});
  });
});
