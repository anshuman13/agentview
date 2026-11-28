import type { McpConfigEntry, McpServer } from '../../../../shared/protocol.js';
import type { McpServerDef } from '../../integrations/mcpClient.js';
import { mcpCall, probeCached } from '../claude/mcp.js';
import { agentviewServer } from './options.js';
import { CodexRpc } from './rpc.js';

type RawServer = { command?: string; args?: string[]; env?: Record<string, string>; url?: string; http_headers?: Record<string, string>; enabled?: boolean };

// The servers a `config/read` reply lists under mcp_servers, as the definitions the MCP client starts.
export function codexServers(reply: ConfigReply): Record<string, McpServerDef> {
  return Object.fromEntries(
    Object.entries(reply.config?.mcp_servers ?? {})
      .filter(([, s]) => s.enabled !== false)
      .map(([name, s]): [string, McpServerDef] => [name, s.url ? { type: 'http', url: s.url, headers: s.http_headers } : { command: s.command, args: s.args, env: s.env }]),
  );
}

type ConfigReply = { config?: { mcp_servers?: Record<string, RawServer> } };

// Every server in the config, the disabled ones too, as the MCP page lists them.
export function codexConfigEntries(reply: ConfigReply): McpConfigEntry[] {
  return Object.entries(reply.config?.mcp_servers ?? {}).map(([name, s]) => ({
    name,
    scope: 'user',
    type: s.url ? 'http' : 'stdio',
    command: s.url ?? (s.command ? [s.command, ...(s.args ?? [])].join(' ') : undefined),
    env: s.env && Object.keys(s.env).length ? Object.keys(s.env) : undefined,
  }));
}

async function readConfig(cwd: string): Promise<ConfigReply> {
  const rpc = await CodexRpc.openQuiet(cwd);
  try {
    return await rpc.request('config/read', { includeLayers: false, cwd });
  } finally {
    rpc.close();
  }
}

export const readCodexServers = async (cwd: string) => codexServers(await readConfig(cwd));
export const codexMcpConfig = async (cwd: string) => codexConfigEntries(await readConfig(cwd));
export const codexMcpDef = async (cwd: string, name: string): Promise<McpServerDef | undefined> => (await readCodexServers(cwd))[name];

export async function codexMcpCall(cwd: string, name: string, tool: string, args: Record<string, unknown>) {
  const def = await codexMcpDef(cwd, name);
  if (!def) return { error: `${name} is not an enabled server in ~/.codex/config.toml`, status: 404 };
  return mcpCall(cwd, name, def, tool, args);
}

export async function codexMcpProbe(cwd: string, refresh = false): Promise<McpServer[]> {
  const servers = { agentview: agentviewServer('mcp-probe'), ...(await readCodexServers(cwd)) };
  return Promise.all(Object.entries(servers).map(([name, def]) => probeCached(cwd, name, 'codex', def, refresh)));
}
