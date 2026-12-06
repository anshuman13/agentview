import os from 'node:os';
import path from 'node:path';
import { readJson, writeJson } from '../../../shared/node/json.js';

// The user's work, personal or hidden group for each MCP service, the same for every provider.
const GROUPS = path.join(os.homedir(), '.agentview', 'mcp-groups.json');
type McpGroups = Record<string, 'work' | 'personal' | 'hidden'>;

export async function mcpGroups(): Promise<McpGroups> {
  const g = await readJson<Record<string, unknown>>(GROUPS, {});
  const out: McpGroups = {};
  if (Array.isArray(g.personal)) for (const s of g.personal) if (typeof s === 'string') out[s] = 'personal';
  for (const [k, v] of Object.entries(g)) if (v === 'work' || v === 'personal' || v === 'hidden') out[k] = v;
  return out;
}

// Changes run one at a time, so two quick changes do not overwrite each other.
let groupWrite: Promise<unknown> = Promise.resolve();
export function setMcpGroup(service: string, group: string): Promise<McpGroups> {
  const run = groupWrite.then(async () => {
    const g = await mcpGroups();
    if (group === 'work' || group === 'personal' || group === 'hidden') g[service] = group;
    else delete g[service];
    await writeJson(GROUPS, g, { pretty: true });
    return g;
  });
  groupWrite = run.catch(() => undefined);
  return run;
}
