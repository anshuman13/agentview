import { readFileSync } from 'node:fs';
import { KEEP_TRANSCRIPTS } from '../../../../shared/node/transcripts.js';
import os from 'node:os';
import path from 'node:path';
import { EDIT_TOOLS } from '../steps.js';
import {
  createSdkMcpServer,
  tool,
  type CanUseTool,
  type HookCallback,
  type McpServerConfig,
  type Options,
  type PermissionMode,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { BIG_BRO, type Effort } from '../../../../shared/protocol.js';
import { ASK_TOOLS, toolInstructions, toolsFor } from '../tools/index.js';
import { taskTools } from '../tools/task.js';
import { WRITING_RULES } from '../tools/status.js';
import { RUN_CODE_RULES } from '../tools/runCode.js';
import type { ToolCtx } from '../tools/tool.js';
import type { TaskLink } from '../types.js';
import { ownChromeMcp, ownProfile } from '../../chrome/launch.js';
import { sandboxOf } from './unattended.js';
import type { Unattended } from '../unattended.js';
import { openRouterEnv, type OpenRouterSettings } from './openrouter.js';

export const STATUS_REMINDER =
  'You have not called mcp__agentview__set_status for a while, so the user sees no progress. Call it now with what you are doing, what is done and the next steps.';

const TREE_S = 330;

const CHROME =
  "For anything in a web browser, use the Claude in Chrome tools. They drive the user's own Chrome, where the user is logged in to work sites, and the user watches that tab in Mekk.";

// A Mac with its own Mekk Chrome lets chats drive it too; it holds its own logins.
const OWN_CHROME =
  "This Mac also runs Mekk's own Chrome, driven with the mcp__browser tools. Use it when the user asks for the Mekk browser, or when a site in Claude in Chrome is signed in to the wrong account.";
const ownChrome = (unattended?: Unattended): Record<string, McpServerConfig> =>
  !unattended && ownProfile() ? { browser: ownChromeMcp() } : {};

// A build task gets the six coding tools, Agent for the helpers its brief allows, the repo's instruction files and set_status, so each fresh task starts near 10k tokens.
const LEAN_TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'Agent'];
const LEAN_STATUS =
  'Report progress with mcp__agentview__set_status: text is one short sentence on what you are doing now, done is one plain sentence on what changed once a task is finished.';
const readOr = (file: string) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

// The instruction files Claude Code would load for cwd: the user's, then each folder from the home folder down to cwd.
// A folder's AGENTS.md counts when it has no CLAUDE.md.
export const repoInstructions = (cwd: string, home = os.homedir()) => {
  const dirs = [path.resolve(cwd)];
  for (let d = path.dirname(dirs[0]); d.startsWith(home + path.sep); d = path.dirname(d)) dirs.unshift(d);
  return [path.join(home, '.claude'), ...dirs]
    .map((d) => readOr(path.join(d, 'CLAUDE.md')) || readOr(path.join(d, 'AGENTS.md')))
    .filter(Boolean)
    .join('\n\n');
};

// Builds run on the engine only from a Claude chat of yours.
type ChatKind = { task?: TaskLink['kind']; openrouter?: OpenRouterSettings | null; unattended?: Unattended };
const plans = (o: ChatKind) => !o.task && !o.openrouter && !o.unattended;
const chatTools = (o: ChatKind) => toolsFor(o.task ?? false, plans(o));

function agentviewServer(o: {
  cwd: string;
  chat: () => string | null;
  host: ToolCtx['host'];
  openrouter?: OpenRouterSettings | null;
  unattended?: Unattended;
  lean?: boolean;
  task?: TaskLink['kind'];
}) {
  return createSdkMcpServer({
    name: 'agentview',
    alwaysLoad: true,
    tools: chatTools(o)
      .filter((t) => !o.lean || t.name === 'set_status' || (o.task && taskTools(o.task).includes(t)))
      .map((t) =>
        tool(t.name, t.description, t.schema, async (args) => ({
          content: [
            {
              type: 'text' as const,
              text: await t.handler(args, {
                cwd: o.cwd,
                chatId: o.chat(),
                provider: o.openrouter ? 'openrouter' : 'claude',
                host: o.host,
                unattended: Boolean(o.unattended),
              }),
            },
          ],
        })),
      ),
  });
}

export function agentOptions(o: {
  cwd: string;
  dirs?: string[];
  resume?: string;
  resumeAt?: string;
  host: ToolCtx['host'];
  chat: () => string | null;
  canUseTool: CanUseTool;
  beforeAgent: HookCallback;
  beforeEdit: HookCallback;
  beforeStatus: HookCallback;
  beforeBash: HookCallback;
  beforeSearch: HookCallback;
  treeRules?: string;
  onSubagentStart: HookCallback;
  beforeTool: HookCallback;
  afterTool: HookCallback;
  onPrompt: HookCallback;
  onStop: HookCallback;
  mcp?: Record<string, McpServerConfig>;
  effort?: Effort;
  mode?: PermissionMode;
  fork?: boolean;
  configDir?: string;
  openrouter?: OpenRouterSettings | null;
  unattended?: Unattended;
  preferences?: string;
  lean?: boolean;
  task?: TaskLink['kind'];
}): Options {
  const full = agentFullOptions(o);
  if (!o.lean || o.openrouter) return full;
  return {
    ...full,
    env: { ...full.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' },
    tools: LEAN_TOOLS,
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append: [LEAN_STATUS, WRITING_RULES, ...(o.treeRules ? [o.treeRules] : []), repoInstructions(o.cwd)].join('\n\n'),
    },
    settingSources: [],
    allowedTools: [
      'mcp__agentview__set_status',
      ...(o.task ? taskTools(o.task).map((t) => `mcp__agentview__${t.name}`) : []),
    ],
    extraArgs: {},
    mcpServers: { agentview: agentviewServer(o) },
    agents: {},
  };
}

function agentFullOptions(o: Parameters<typeof agentOptions>[0]): Options {
  return {
    cwd: o.cwd,
    ...(o.dirs?.length && { additionalDirectories: o.dirs }),
    resume: o.resume,
    resumeSessionAt: o.resumeAt,
    forkSession: o.fork,
    effort: o.effort,
    env: agentEnv(o),
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append: [
        toolInstructions(plans(o)),
        ...(o.preferences ? [o.preferences] : []),
        ...(o.treeRules ? [o.treeRules] : []),
        ...(o.unattended ? [] : [RUN_CODE_RULES, CHROME, ...(ownProfile() ? [OWN_CHROME] : [])]),
      ].join(' '),
    },
    settingSources: ['user', 'project', 'local'],
    settings: KEEP_TRANSCRIPTS,
    includePartialMessages: true,
    includeHookEvents: true,
    enableFileCheckpointing: true,
    allowedTools: chatTools(o)
      .filter((t) => !ASK_TOOLS.includes(t.name))
      .map((t) => `mcp__agentview__${t.name}`),
    disallowedTools: [
      'mcp__playwright',
      ...(o.unattended
        ? ['Bash(git push:*)', 'Bash(gh:*)', ...o.unattended.denyRead.map((d) => `Read(/${d}/**)`)]
        : []),
      ...(o.openrouter && Object.values(o.openrouter.models).some((m) => !m.startsWith('anthropic/'))
        ? ['WebSearch']
        : []),
    ],
    extraArgs: o.unattended ? {} : { chrome: null },
    ...(o.unattended && { sandbox: sandboxOf(o.unattended) }),
    permissionMode: o.mode ?? 'auto',
    mcpServers: { agentview: agentviewServer(o), ...ownChrome(o.unattended), ...o.mcp },
    toolConfig: { askUserQuestion: { previewFormat: 'markdown' } },
    canUseTool: o.canUseTool,
    perTaskStopAffordance: true,
    ...(!o.openrouter && { agentProgressSummaries: true }),
    agents: o.openrouter
      ? {}
      : {
          [BIG_BRO]: {
            description:
              'Fable, the most capable model. Only for a really hard problem you could not resolve yourself: a bug that survived several attempts, a risky design decision, or subtle correctness reasoning. The user approves every call, so put the full question and context in the prompt. If the call is declined, continue without it.',
            prompt:
              'You are Fable, consulted as a senior engineer on one hard problem. Investigate what you need, then answer with a clear recommendation and the reasoning behind it. Be concise.',
            model: 'claude-fable-5-2',
            tools: ['Read', 'Bash', 'WebSearch', 'WebFetch'],
          },
        },
    hooks: {
      PreToolUse: [
        { matcher: 'Agent|Task', hooks: [o.beforeAgent] },
        { matcher: EDIT_TOOLS.join('|'), hooks: [o.beforeEdit], timeout: TREE_S },
        {
          matcher: 'mcp__agentview__(set_status|task_blocked|(task|subtask|review|compare|recap)_done)',
          hooks: [o.beforeStatus],
        },
        // Making a worktree in a big repo can take minutes.
        { matcher: 'Bash', hooks: [o.beforeBash], timeout: TREE_S },
        { matcher: 'Grep|Glob', hooks: [o.beforeSearch] },
        ...(o.unattended
          ? [{ matcher: 'WebFetch|ListMcpResourcesTool|ReadMcpResourceTool|mcp__.*', hooks: [o.beforeTool] }]
          : []),
      ],
      PostToolUse: [{ hooks: [o.afterTool] }],
      UserPromptSubmit: [{ hooks: [o.onPrompt] }],
      Stop: [{ hooks: [o.onStop] }],
      SubagentStart: [{ hooks: [o.onSubagentStart] }],
    },
    stderr: (d) => process.stderr.write(d),
  };
}

export function userMessage(text: string): SDKUserMessage {
  return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null };
}

function agentEnv(o: Parameters<typeof agentOptions>[0]): Options['env'] {
  return {
    // biome-ignore lint/style/noProcessEnv: the Claude process inherits the server's environment
    ...process.env,
    CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
    ...(!o.unattended && { CLAUDE_CODE_ARTIFACT: '1' }),
    ...(o.configDir && { CLAUDE_CONFIG_DIR: o.configDir }),
    ...(o.openrouter && openRouterEnv(o.openrouter)),
  };
}
