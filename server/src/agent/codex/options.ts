import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOCK } from '../../socket.js';
import { ASK_TOOLS, TOOL_INSTRUCTIONS } from '../tools/index.js';
import { preferencesText } from '../tools/wiki.js';

const STDIO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../tools/stdio.ts');

export const agentviewServer = (chatId: string, task = false) => ({
  command: process.execPath,
  args: [STDIO],
  env: { AGENTVIEW_CHAT: chatId, AGENTVIEW_HOST_SOCK: SOCK, ...(task && { AGENTVIEW_TASK: '1' }) },
});

export const threadParams = (chatId: string, cwd: string, rules?: string, task = false) => ({
  developerInstructions: [TOOL_INSTRUCTIONS, preferencesText(cwd), rules].filter(Boolean).join(' '),
  config: {
    project_doc_fallback_filenames: ['CLAUDE.md'],
    'tools.update_plan': { enabled: true },
    'mcp_servers.agentview': {
      ...agentviewServer(chatId, task),
      default_tools_approval_mode: 'approve',
      tools: Object.fromEntries(ASK_TOOLS.map((t) => [t, { approval_mode: 'prompt' }])),
    },
  },
});
