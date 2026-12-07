import os from 'node:os';
import path from 'node:path';
import type {
  Account,
  ConnectorGroup,
  ConnectorStatus,
  McpConfigEntry,
  McpSchema,
  McpServer,
  McpTool,
} from '../../../../../shared/protocol.js';
import { errText } from '../../../../../shared/util.js';
import { configDir, loggedInAccounts } from '../accounts.js';
import { callTool, probe, stop, text, type McpServerDef } from '../../../integrations/mcpClient.js';
import { readJson } from '../../../../../shared/node/json.js';
import { exec, type ExecError } from '../../../../../shared/node/exec.js';
import { cached } from '../../../cached.js';

type Config = McpServerDef | undefined;
type Status = {
  name: string;
  status: string;
  error?: string;
  scope?: string;
  source?: string;
  serverInfo?: { name: string; version: string };
  config?: Config;
  tools?: { name: string; description?: string; annotations?: { readOnly?: boolean; destructive?: boolean } }[];
};

const transportName = (c: Config) =>
  c?.type === 'claudeai-proxy' ? 'claudeai' : (c?.type ?? (c?.url ? 'http' : c?.command ? 'stdio' : undefined));
const commandOf = (c: Config) => c?.url ?? (c?.command ? [c.command, ...(c.args ?? [])].join(' ') : undefined);
const envOf = (c: Config) => (c?.env && Object.keys(c.env).length ? Object.keys(c.env) : undefined);

function toolsOf(s: Status, toolNames: string[]): McpTool[] | undefined {
  if (s.tools)
    return s.tools.map((t) => ({
      name: t.name,
      description: t.description,
      readOnly: t.annotations?.readOnly,
      destructive: t.annotations?.destructive,
    }));
  const prefix = `mcp__${s.name}__`;
  const names = toolNames.filter((t) => t.startsWith(prefix)).map((t) => ({ name: t.slice(prefix.length) }));
  return names.length ? names : undefined;
}

export function mcpFrom(list: Status[], toolNames: string[] = []): McpServer[] {
  return list
    .filter((s) => s.name !== 'agentview')
    .map((s) => ({
      name: s.name,
      status: s.status,
      scope: s.source ?? s.scope,
      type: transportName(s.config) ?? (s.scope === 'claudeai' ? 'claudeai' : undefined),
      command: commandOf(s.config),
      env: envOf(s.config),
      version: s.serverInfo?.version,
      error: s.error,
      tools: toolsOf(s, toolNames),
    }));
}

type Servers = Record<string, McpServerDef>;
type Approval = {
  enableAllProjectMcpServers?: unknown;
  enabledMcpjsonServers?: unknown;
  disabledMcpjsonServers?: unknown;
};
// The parts of ~/.claude.json (and of a repo's .mcp.json, which has only mcpServers) read here.
type ClaudeJson = {
  mcpServers?: Servers;
  projects?: Record<string, Approval & { mcpServers?: Servers; hasTrustDialogAccepted?: unknown }>;
};

// ~/.claude.json and the repo's .mcp.json
const readConfigs = (cwd: string) =>
  Promise.all([
    readJson<ClaudeJson>(path.join(os.homedir(), '.claude.json'), {}),
    readJson<ClaudeJson>(path.join(cwd, '.mcp.json'), {}),
  ]);

export function configEntries(
  servers: Record<string, Config> | undefined,
  scope: McpConfigEntry['scope'],
): McpConfigEntry[] {
  return Object.entries(servers ?? {}).map(([name, s]) => ({
    name,
    scope,
    type: transportName(s) ?? 'stdio',
    command: commandOf(s),
    env: envOf(s),
  }));
}

export async function mcpConfig(cwd: string): Promise<McpConfigEntry[]> {
  const [user, repo] = await readConfigs(cwd);
  return [
    ...configEntries(user.mcpServers, 'user'),
    ...configEntries(user.projects?.[cwd]?.mcpServers, 'local'),
    ...configEntries(repo.mcpServers, 'project'),
  ];
}

type Def = { name: string; scope: McpConfigEntry['scope']; def: McpServerDef };

export function configDefs(user: ClaudeJson, repo: ClaudeJson, cwd: string): Def[] {
  const by = new Map<string, Def>();
  for (const [scope, servers] of [
    ['user', user.mcpServers],
    ['project', repo.mcpServers],
    ['local', user.projects?.[cwd]?.mcpServers],
  ] as const) {
    for (const [name, def] of Object.entries(servers ?? {})) by.set(name, { name, scope, def });
  }
  return [...by.values()];
}

export async function configDef(cwd: string, name: string) {
  const [user, repo] = await readConfigs(cwd);
  return configDefs(user, repo, cwd).find((d) => d.name === name)?.def;
}

const has = (list: unknown, name: string) => Array.isArray(list) && list.includes(name);

export function approved(name: string, sources: Approval[]) {
  if (sources.some((s) => has(s.disabledMcpjsonServers, name))) return false;
  return sources.some((s) => s.enableAllProjectMcpServers === true || has(s.enabledMcpjsonServers, name));
}

// The repo's own .claude/settings.json counts only once Claude Code's trust dialog was accepted for that folder.
const readApprovals = async (cwd: string, user: ClaudeJson): Promise<Approval[]> => {
  const project = user.projects?.[cwd] ?? {};
  const files = [path.join(os.homedir(), '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json')];
  if (project.hasTrustDialogAccepted === true) files.push(path.join(cwd, '.claude', 'settings.json'));
  return [...(await Promise.all(files.map((f) => readJson<Approval>(f, {})))), project];
};

// Servers Claude Code would start in this folder: user and local scope, plus approved project servers.
export async function allowedServers(cwd: string): Promise<Record<string, McpServerDef>> {
  const [user, repo] = await readConfigs(cwd);
  const sources = await readApprovals(cwd, user);
  return Object.fromEntries(
    configDefs(user, repo, cwd)
      .filter((d) => runs(d, sources))
      .map((d) => [d.name, d.def]),
  );
}

export const runs = (d: Def, sources: Approval[]) => d.scope !== 'project' || approved(d.name, sources);

export async function inSettings(cwd: string, name: string) {
  const [user, repo] = await readConfigs(cwd);
  const d = configDefs(user, repo, cwd).find((d) => d.name === name);
  return !!d && runs(d, await readApprovals(cwd, user));
}

export const authError = (msg: string) => /needs auth|HTTP 401|HTTP 403|unauthori[sz]ed/i.test(msg);

const rowOf = (name: string, scope: string, def: McpServerDef) => ({
  name,
  scope,
  type: transportName(def),
  command: commandOf(def),
  env: envOf(def),
});

export async function probeOne(
  name: string,
  scope: string,
  def: McpServerDef,
  cwd?: string,
  run = probe,
): Promise<McpServer> {
  const base = rowOf(name, scope, def);
  if (base.type === 'sse')
    return {
      ...base,
      status: 'disabled',
      error: 'The MCP tab cannot probe SSE servers. Claude Code still connects to it in chats.',
    };
  const key = `probe:${cwd}:${name}:${JSON.stringify(def)}`;
  try {
    const t0 = Date.now();
    const { info, tools } = await run(key, def, cwd);
    return {
      ...base,
      status: 'connected',
      ms: Math.round(Date.now() - t0),
      version: info?.version,
      tools: tools.map((t) => ({
        name: t.name,
        title: t.title ?? t.annotations?.title,
        description: t.description,
        readOnly: t.annotations?.readOnlyHint,
        destructive: t.annotations?.destructiveHint,
        inputSchema: t.inputSchema as McpSchema | undefined,
      })),
    };
  } catch (err) {
    const msg = errText(err);
    return { ...base, status: authError(msg) ? 'needs-auth' : 'failed', error: msg };
  } finally {
    stop(key);
  }
}

const TTL = 60_000;
const cache = new Map<string, { at: number; done: boolean; row: Promise<McpServer> }>();

export function probeCached(
  cwd: string,
  name: string,
  scope: string,
  def: McpServerDef,
  refresh: boolean,
): Promise<McpServer> {
  const key = `${cwd}:${name}:${JSON.stringify(def)}`;
  const hit = cache.get(key);
  if (hit && (!hit.done || (!refresh && Date.now() - hit.at < TTL))) return hit.row;
  const entry = { at: Date.now(), done: false, row: probeOne(name, scope, def, cwd) };
  void entry.row.then(() => {
    entry.done = true;
    entry.at = Date.now();
  });
  cache.set(key, entry);
  return entry.row;
}

export async function mcpProbe(cwd: string, refresh = false): Promise<McpServer[]> {
  const [user, repo] = await readConfigs(cwd);
  const sources = await readApprovals(cwd, user);
  return Promise.all(
    configDefs(user, repo, cwd).map(async (d) => {
      const { name, scope, def } = d;
      if (!runs(d, sources))
        return {
          ...rowOf(name, scope, def),
          status: 'disabled',
          error: 'Not approved in Claude Code, so AgentView does not start it',
        };
      return probeCached(cwd, name, scope, def, refresh);
    }),
  );
}

export async function mcpCall(
  cwd: string,
  name: string,
  def: McpServerDef,
  tool: string,
  args: Record<string, unknown>,
  run = callTool,
): Promise<{ text: string; isError: boolean } | { error: string }> {
  const type = transportName(def);
  if (type === 'claudeai' || type === 'sse')
    return {
      error: `${name} is ${type === 'sse' ? 'an SSE server' : 'a claude.ai connector'}, so the MCP tab cannot run its tools. Ask Claude to use it in the chat.`,
    };
  const key = `call:${cwd}:${name}:${JSON.stringify(def)}`;
  try {
    return { text: text(await run(key, def, tool, args, 60_000, cwd)), isError: false };
  } catch (err) {
    const msg = errText(err);
    if (authError(msg) || /needs login/.test(msg))
      return {
        error: `${name} needs an OAuth login, so the MCP tab cannot run its tools. Ask Claude to use it in the chat.`,
      };
    return { text: msg, isError: true };
  } finally {
    stop(key);
  }
}

// A tool call from the MCP page: only servers Claude Code would start in this folder.
export async function claudeMcpCall(cwd: string, name: string, tool: string, args: Record<string, unknown>) {
  const def = await configDef(cwd, name);
  if (!def) return { error: `${name} is not in your MCP config`, status: 404 };
  if (!(await inSettings(cwd, name)))
    return { error: `${name} is not approved in Claude Code, so AgentView does not start it`, status: 403 };
  return mcpCall(cwd, name, def, tool, args);
}

// claude.ai connector status per Claude account, from `claude mcp list`, so the page knows every account without a chat on each.
type Connector = { name: string; status: ConnectorStatus };
type Connectors = Record<string, Connector[]>;

async function listConnectors(account: Account): Promise<Connector[]> {
  // biome-ignore lint/style/noProcessEnv: MCP servers inherit the server's environment
  const env = { ...process.env };
  delete env.CLAUDE_CONFIG_DIR;
  const dir = configDir(account);
  if (dir) env.CLAUDE_CONFIG_DIR = dir;
  // A failing server makes the command exit non-zero; the list it printed still holds.
  const stdout = await exec('claude', ['mcp', 'list'], { cwd: os.tmpdir(), env, timeout: 60_000 }).then(
    (r) => r.stdout,
    (err: ExecError) => {
      if (!err.stdout?.trim()) throw err;
      return err.stdout;
    },
  );
  return parseConnectors(stdout);
}

export function parseConnectors(stdout: string): Connector[] {
  return stdout.split('\n').flatMap((line) => {
    const m = /^(claude\.ai [^:]+): .* - (.+)$/.exec(line.trim());
    if (!m) return [];
    return [
      { name: m[1], status: /Connected/.test(m[2]) ? 'connected' : /auth/i.test(m[2]) ? 'needs-auth' : 'failed' },
    ];
  });
}

// One group per account, named by its label; the CLI lists only the connectors that are on.
export function connectorGroups(status: Connectors, labels: Record<Account, string>): ConnectorGroup[] {
  return (Object.entries(status) as [Account, Connector[]][]).map(([account, list]) => ({
    label: labels[account] ?? account,
    account,
    connectors: list.map((c) => ({
      id: c.name,
      name: c.name.replace(/^claude\.ai /, ''),
      status: c.status,
      enabled: true,
    })),
  }));
}

// One listing runs at a time and is shared by every caller. An expired one is returned at once and refreshed in the background.
const connectors = cached(
  async (): Promise<Connectors> => {
    const accounts = loggedInAccounts();
    const lists = await Promise.all(accounts.map(listConnectors));
    return Object.fromEntries(accounts.map((a, i) => [a, lists[i]]));
  },
  5 * 60_000,
  true,
);
export const connectorStatus = (refresh = false) => connectors(refresh);
