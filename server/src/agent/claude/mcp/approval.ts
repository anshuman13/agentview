import type { HookInput, HookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import type { PermissionDecision } from '../../types.js';
import { BIG_BRO } from '../../../../../shared/protocol.js';

export const bigBroRequest = (input: HookInput) => {
  if (input.hook_event_name !== 'PreToolUse') return null;
  const toolInput = (input.tool_input ?? {}) as Record<string, unknown>;
  return toolInput.subagent_type === BIG_BRO
    ? { toolName: input.tool_name, toolInput, title: `Ask Fable: ${String(toolInput.description ?? 'a hard problem')}` }
    : null;
};

export const bigBroVerdict = (d: PermissionDecision): HookJSONOutput => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: d.behavior,
    permissionDecisionReason:
      d.behavior === 'allow' ? undefined : d.note ? d.message : 'The user declined to ask Fable. Continue without it.',
  },
});
