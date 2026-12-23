import { createInterface } from 'node:readline';
import { callHost, mcpReply } from './mcp.js';
import { toolsFor } from './index.js';

// The MCP server codex starts for a chat: it lists the shared tools and runs each call in the agent host. The thread config
// makes Codex ask before the tools in ASK_TOOLS, and the host refuses them for unattended chats.
// biome-ignore lint/style/noProcessEnv: a child process whose chat and host socket come from its parent
const { AGENTVIEW_CHAT: chat = '', AGENTVIEW_HOST_SOCK: sock = '', AGENTVIEW_TASK: task } = process.env;

createInterface({ input: process.stdin }).on('line', async (line) => {
  const reply = await mcpReply(JSON.parse(line), toolsFor(Boolean(task)), (name, args) =>
    callHost(sock, chat, name, args),
  );
  if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
});
