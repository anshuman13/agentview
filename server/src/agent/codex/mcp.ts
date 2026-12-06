import type { McpConfigEntry, McpServer } from '../../../../shared/protocol.js';
import type { McpServerDef } from '../../integrations/mcpClient.js';
import { mcpCall, probeCached } from '../claude/mcp/mcp.js';
import { agentviewServer } from './options.js';
import { CodexRpc } from './rpc.js';

type RawServer = {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  http_headers?: Record<string, string>;
  enabled?: boolean;
};

// The servers a `config/read` reply lists under mcp_servers, as the definitions the MCP client starts.
export function codexServers(reply: ConfigReply): Record<string, McpServerDef> {
  return Object.fromEntries(
    Object.entries(reply.config?.mcp_servers ?? {})
      .filter(([, s]) => s.enabled !== false)
      .map(([name, s]): [string, McpServerDef] => [
        name,
        s.url
          ? { type: 'http', url: s.url, headers: s.http_headers }
          : { command: s.command, args: s.args, env: s.env },
      ]),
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

type Rpc = { request<T = unknown>(method: string, params?: unknown): Promise<T> };
type Edit = { keyPath: string; value: unknown; mergeStrategy: 'upsert' };

const OWN = 'agentview';
const refuseOwn = (name: string) => {
  if (name === OWN) throw new Error('AgentView adds its own server to every chat');
};

// The config.toml keys for one server, as Codex names them.
export function serverEdits(name: string, def: McpServerDef): Edit[] {
  const at = `mcp_servers.${name}`;
  const fields: Record<string, unknown> = def.url
    ? { url: def.url, http_headers: def.headers }
    : { command: def.command, args: def.args, env: def.env };
  return [...Object.entries(fields), ['enabled', true] as const]
    .filter(([, v]) => v !== undefined)
    .map(([k, value]) => ({ keyPath: `${at}.${k}`, value, mergeStrategy: 'upsert' }));
}

export async function addCodexServer(rpc: Rpc, name: string, def: McpServerDef) {
  refuseOwn(name);
  await rpc.request('config/batchWrite', { edits: serverEdits(name, def) });
  await rpc.request('config/mcpServer/reload');
}

export async function toggleCodexServer(rpc: Rpc, name: string, enabled: boolean) {
  refuseOwn(name);
  await rpc.request('config/value/write', {
    keyPath: `mcp_servers.${name}.enabled`,
    value: enabled,
    mergeStrategy: 'upsert',
  });
  await rpc.request('config/mcpServer/reload');
}

export async function loginCodexServer(rpc: Rpc, name: string, threadId?: string) {
  refuseOwn(name);
  const { authorizationUrl } = await rpc.request<{ authorizationUrl: string }>('mcpServer/oauth/login', {
    name,
    ...(threadId && { threadId }),
  });
  return { authUrl: authorizationUrl };
}

export const readCodexServers = async (cwd: string) => codexServers(await readConfig(cwd));
export const codexMcpConfig = async (cwd: string) => codexConfigEntries(await readConfig(cwd));
export const codexMcpDef = async (cwd: string, name: string): Promise<McpServerDef | undefined> =>
  (await readCodexServers(cwd))[name];

export async function codexMcpCall(cwd: string, name: string, tool: string, args: Record<string, unknown>) {
  const def = await codexMcpDef(cwd, name);
  if (!def) return { error: `${name} is not an enabled server in ~/.codex/config.toml`, status: 404 };
  return mcpCall(cwd, name, def, tool, args);
}

export async function codexMcpProbe(cwd: string, refresh = false): Promise<McpServer[]> {
  const servers = { agentview: agentviewServer('mcp-probe'), ...(await readCodexServers(cwd)) };
  return Promise.all(Object.entries(servers).map(([name, def]) => probeCached(cwd, name, 'codex', def, refresh)));
}
