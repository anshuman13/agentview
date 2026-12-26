import { editedPath } from '../../steps.js';
import { WRITING_RULES } from '../../tools/status.js';
import type { HookInput, HookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import type { AgentHost } from '../../types.js';
import type { Told } from '../../told.js';
import { STATUS_REMINDER } from '../options.js';
import { denyTool, editDenied, toolDenied } from '../unattended.js';
import type { Unattended } from '../../unattended.js';
import { bigBroRequest, bigBroVerdict } from './approval.js';
import { BIG_BRO } from '../../../../../shared/protocol.js';
import { treeBash, treeEdit, treeSearch } from './treeHooks.js';
import { longSleep, SLEEP_REFUSAL } from '../sleepGuard.js';

const STATUS_EVERY = 8;
export const SUBAGENT_STEPS = `After each finished task call mcp__agentview__set_status with done: one plain sentence saying what you changed or found, not the process. Unless your instructions give a return format, keep your final report to 3 sentences. ${WRITING_RULES}`;
// Fable answers one question, so it does not work in steps.
const NO_STEPS = new Set([BIG_BRO]);

// A subagent always runs in the background, so the chat stays free while it works.
function inBackground(input: HookInput): HookJSONOutput {
  if (input.hook_event_name !== 'PreToolUse') return {};
  const toolInput = (input.tool_input ?? {}) as Record<string, unknown>;
  if (toolInput.run_in_background !== false) return {};
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      updatedInput: { ...toolInput, run_in_background: true },
    },
  };
}

// The callbacks the CLI makes around tool calls and when a turn stops.
export class ToolHooks {
  private sinceStatus = 0;

  constructor(private host: AgentHost) {}

  async beforeAgent(input: HookInput, signal: AbortSignal): Promise<HookJSONOutput> {
    const req = bigBroRequest(input);
    if (!req) return inBackground(input);
    const r = await this.host.ask(req.toolName, req.toolInput, { signal, title: req.title });
    return bigBroVerdict(r);
  }

  // Marks a subagent's set_status call, so its steps stay out of the chat's status line. Its task calls are refused.
  beforeStatus(input: HookInput): HookJSONOutput {
    if (input.hook_event_name !== 'PreToolUse' || !input.agent_id) return {};
    if (!input.tool_name.endsWith('__set_status')) return denyTool('Only the agent of the task itself can end it.');
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        updatedInput: { ...(input.tool_input as Record<string, unknown>), agent: input.agent_id },
      },
    };
  }

  onSubagentStart(input: HookInput): HookJSONOutput {
    if (input.hook_event_name !== 'SubagentStart' || NO_STEPS.has(input.agent_type)) return {};
    return { hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: SUBAGENT_STEPS } };
  }

  async beforeEdit(input: HookInput, unattended?: Unattended): Promise<HookJSONOutput> {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const elsewhere = await treeEdit(input, this.host.tree);
    if (elsewhere) return elsewhere;
    const file = editedPath(input.tool_input);
    const denied = file && unattended && editDenied(file, unattended);
    if (denied) return denyTool(denied);
    if (file) this.host.captureEdit(file);
    return {};
  }

  beforeSearch(input: HookInput): HookJSONOutput {
    return treeSearch(input, this.host.tree);
  }

  async beforeBash(input: HookInput): Promise<HookJSONOutput> {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const { command, run_in_background } = (input.tool_input ?? {}) as {
      command?: string;
      run_in_background?: boolean;
    };
    if (longSleep(command ?? '', run_in_background)) return denyTool(SLEEP_REFUSAL);
    return (await treeBash(input, this.host.tree)) ?? {};
  }

  beforeTool(input: HookInput, unattended: Unattended): HookJSONOutput {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const denied = toolDenied(input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>, unattended);
    return denied ? denyTool(denied) : {};
  }

  afterTool(input: HookInput): HookJSONOutput {
    if (input.agent_id || input.hook_event_name !== 'PostToolUse') return {};
    if (input.tool_name.endsWith('__set_status')) this.sinceStatus = 0;
    else if (++this.sinceStatus >= STATUS_EVERY) {
      this.sinceStatus = 0;
      return { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: STATUS_REMINDER } };
    }
    return {};
  }

  // Your message brings what you changed in Memory since the agent was told.
  async onPrompt(input: HookInput, told: Told): Promise<HookJSONOutput> {
    if (input.hook_event_name !== 'UserPromptSubmit' || input.agent_id) return {};
    const news = await told.news();
    return news ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: news } } : {};
  }

  async onStop(input: HookInput): Promise<HookJSONOutput> {
    if (input.hook_event_name !== 'Stop' || input.agent_id) return {};
    this.host.crons = input.session_crons ?? [];
    return {};
  }
}
