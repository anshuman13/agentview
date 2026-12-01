import { z } from 'zod';
import { BUILD_RULES, buildTool } from './build.js';
import { chatSearchTool } from './chats.js';
import { DATA_RULES, dataFindTool, dataWriteTool } from './data.js';
import { FINANCE_RULES, financeTool } from './finance.js';
import { findingsTool } from './findings.js';
import { PHONE_ALARM_RULES, phoneAlarmTool } from './phoneAlarm.js';
import { runCodeTool } from './runCode.js';
import { STATUS_RULES, statusTool } from './status.js';
import type { Tool, ToolCtx } from './tool.js';
import { TRAVEL_RULES, travelTool } from './travel.js';
import { WIKI_RULES, wikiPageTool, wikiProposeTool, wikiSearchTool } from './wiki.js';

// The tools every provider's chats get, as mcp__agentview__<name>.
export const TOOLS: Tool[] = [statusTool, wikiSearchTool, wikiPageTool, wikiProposeTool, chatSearchTool, dataFindTool, dataWriteTool, findingsTool, buildTool, runCodeTool, travelTool, financeTool, phoneAlarmTool];

// Tools that go through the chat's permission mode like Bash, since they run code.
export const ASK_TOOLS = ['run_code'];

// The chat runs in AgentView, so advice for the claude terminal does not apply.
const HOST_RULES = [
  "This chat runs inside AgentView, the user's own IDE-like app on this Mac, reached from a browser and an Android phone app; it is not a terminal and the user cannot see this Mac's screen.",
  'AgentView shows the chat beside an editor pane (files with their diff against HEAD, Markdown rendered), an Explorer, Source Control, a terminal and a Browser tab showing Chrome.',
  'A file path in inline code in your reply, absolute or relative to the chat folder, with an optional :line, opens in the editor pane when the user clicks it, and a Markdown file you write gets a card that opens it. So to show a file, write its path; never open it with open, TextEdit or another Mac app, and do not paste a whole file into the reply.',
  'Never tell the user to run claude --continue, start a new terminal session or restart Claude Code.',
  'An MCP server or connector that connects after this chat started is not loaded here; it loads when AgentView restarts the server (Developer: Restart Server When Agents Are Idle). Say that in one line and carry on with the rest of the work.',
].join(' ');

export const TOOL_INSTRUCTIONS = [HOST_RULES, STATUS_RULES, WIKI_RULES, DATA_RULES, BUILD_RULES, TRAVEL_RULES, FINANCE_RULES, PHONE_ALARM_RULES].join(' ');

export async function callTool(name: string, args: unknown, ctx: ToolCtx, tools = TOOLS): Promise<string> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`No tool ${name}`);
  return tool.handler(z.object(tool.schema).parse(args), ctx);
}
