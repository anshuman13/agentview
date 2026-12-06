import os from 'node:os';
import path from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { readJsonSync } from '../../../shared/node/json.js';
import type { Account } from '../../../shared/protocol.js';
import { ACCOUNT_OF } from '../calendar/calendar.js';
import { ask } from '../core/claude.js';
import { DB_DIR } from '../core/db.js';
import { PROFILE } from './slackSave.js';

// How the Slack jobs reach Slack: the config file and one model run with the Slack read tools. Kept apart from slack.ts,
// which imports the jobs that use them.
const SLACK = 'mcp__claude_ai_Slack__';
export const READ_TOOLS = [
  'slack_search_public_and_private',
  'slack_read_channel',
  'slack_read_thread',
  'slack_list_user_channels',
  'slack_read_user_profile',
].map((t) => SLACK + t);

// Kept outside the repo in ~/.agentview/assistant/slack.json: my Slack user id, the workspace domain and the channels to watch.
export type SlackConfig = { me: string; domain: string; channels: string[]; push?: { from: number; to: number } };

export function slackConfig(file = path.join(DB_DIR, 'slack.json')): SlackConfig | null {
  const c = readJsonSync<SlackConfig | null>(file, null);
  return typeof c?.me === 'string' && Array.isArray(c.channels) ? c : null;
}

export type Tools = NonNullable<Parameters<typeof createSdkMcpServer>[0]['tools']>;

// Stops as soon as done() says the work is saved, so the model does not spend turns repeating itself.
export type RunUsage = {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  usd: number;
  turns: number;
};

export async function run(
  prompt: string,
  model: 'haiku' | 'sonnet' | 'opus',
  tools: Tools,
  maxTurns: number,
  done = () => false,
  read = READ_TOOLS,
  onUsage?: (u: RunUsage) => void,
  account: Account = ACCOUNT_OF[PROFILE],
  onUser?: (text: string) => void,
) {
  let result = '';
  for await (const m of ask(account, prompt, {
    model,
    maxTurns,
    cwd: os.tmpdir(),
    tools: [],
    env: { ENABLE_TOOL_SEARCH: 'false' },
    ...(model === 'haiku' ? { thinking: { type: 'disabled' as const } } : { effort: 'medium' as const }),
    mcpServers: { codex: createSdkMcpServer({ name: 'codex', tools }) },
    allowedTools: [...read, ...tools.map((t) => `mcp__codex__${t.name}`)],
    permissionMode: 'dontAsk',
  })) {
    if (m.type === 'result') {
      onUsage?.({
        input: m.usage.input_tokens,
        output: m.usage.output_tokens,
        cache_read: m.usage.cache_read_input_tokens,
        cache_write: m.usage.cache_creation_input_tokens,
        usd: m.total_cost_usd,
        turns: m.num_turns,
      });
      if (m.subtype !== 'success') throw new Error(`Ended with ${m.subtype}`);
      result = m.result.trim();
    }
    if (m.type === 'user') onUser?.(JSON.stringify(m.message.content));
    if (m.type === 'user' && done()) break;
  }
  return result;
}
