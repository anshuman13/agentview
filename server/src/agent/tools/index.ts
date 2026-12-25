import { z } from 'zod';
import {
  approveBuildTool,
  BUILD_RULES,
  buildStateTool,
  buildTool,
  ENGINE_BUILD_RULES,
  engineStartTool,
} from './build.js';
import { chatSearchTool } from './chats.js';
import { DATA_RULES, dataFindTool, dataWriteTool } from './data.js';
import { FINANCE_RULES, financeTool } from './finance.js';
import { findingsTool } from './findings.js';
import { LOOK_AT_PAGE_RULES, lookAtPageTool } from './lookAtPage.js';
import { OPEN_FILE_RULES, openFileTool } from './openFile.js';
import { PHONE_ALARM_RULES, phoneAlarmTool } from './phoneAlarm.js';
import { planTool } from './plan.js';
import { runCodeTool } from './runCode.js';
import { REPLY_RULES, STATUS_RULES, WRITING_RULES, statusTool } from './status.js';
import type { TaskLink } from '../types.js';
import { TASK_TOOLS, taskTools } from './task.js';
import type { Tool, ToolCtx } from './tool.js';
import { TRAVEL_RULES, travelTool } from './travel.js';
import { WIKI_RULES, wikiPageTool, wikiProposeTool, wikiRetireTool, wikiSearchTool } from './wiki.js';

// The tools every provider's chats get, as mcp__agentview__<name>.
export const TOOLS: Tool[] = [
  statusTool,
  openFileTool,
  lookAtPageTool,
  wikiSearchTool,
  wikiPageTool,
  wikiProposeTool,
  wikiRetireTool,
  chatSearchTool,
  dataFindTool,
  dataWriteTool,
  findingsTool,
  buildTool,
  approveBuildTool,
  runCodeTool,
  travelTool,
  financeTool,
  phoneAlarmTool,
];

// Only the session of a build's task can end that task. In Claude it says by its kind which tools it gets. plans: a chat that can have a build on the engine.
export const toolsFor = (task: boolean | TaskLink['kind'], plans = false): Tool[] => [
  ...new Set([
    ...(plans ? TOOLS.map((t) => (t.name === buildTool.name ? (engineStartTool as Tool) : t)) : TOOLS),
    ...(typeof task === 'string' ? taskTools(task) : task ? TASK_TOOLS : []),
    ...(plans ? [planTool, buildStateTool as Tool] : []),
  ]),
];

// Tools that go through the chat's permission mode like Bash, since they run code.
export const ASK_TOOLS = ['run_code'];

// The chat runs in Mekk, so advice for the claude terminal does not apply.
const HOST_RULES = [
  "This chat runs on this Mac inside Mekk, the user's own IDE-like app, used from a desktop app and an Android phone app; it is not a terminal and the user cannot see this Mac's screen.",
  'Mekk shows the chat beside an editor pane (files with their diff against HEAD, Markdown rendered), an Explorer, Source Control and a terminal.',
  'The editor follows the files you change while your turn runs. A file path in inline code in your reply also opens there when clicked.',
  'Never tell the user to run claude --continue, start a new terminal session or restart Claude Code.',
  'An MCP server or connector that connects after this chat started is not loaded here; it loads when Mekk restarts the server (Developer: Restart Server When Agents Are Idle). Say that in one line and carry on with the rest of the work.',
].join(' ');

export const toolInstructions = (plans: boolean) =>
  [
    HOST_RULES,
    OPEN_FILE_RULES,
    LOOK_AT_PAGE_RULES,
    STATUS_RULES,
    REPLY_RULES,
    WRITING_RULES,
    WIKI_RULES,
    DATA_RULES,
    plans ? ENGINE_BUILD_RULES : BUILD_RULES,
    TRAVEL_RULES,
    FINANCE_RULES,
    PHONE_ALARM_RULES,
  ].join(' ');
export const TOOL_INSTRUCTIONS = toolInstructions(false);

export async function callTool(name: string, args: unknown, ctx: ToolCtx, tools = TOOLS): Promise<string> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`No tool ${name}`);
  return tool.handler(z.object(tool.schema).parse(args), ctx);
}
