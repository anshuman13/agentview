import type { ConnectorGroup, McpServer } from '../../../shared/protocol';
import { save, stored } from '../ui/util';
import { merge, type Row } from './mcpHelpers';

const CONNECTORS = 'agentview.mcp.connectors';

// Keeps the last connector list seen per account, so both accounts show whichever one this chat runs on.
function connectorsByAccount(account: string, live: Row[]): Row[] {
  const seen = stored<Record<string, Row[]>>(CONNECTORS, {});
  const mine = live.filter((r) => r.type === 'claudeai');
  if (mine.length) {
    seen[account] = mine.map(
      (r) =>
        ({
          name: r.name,
          type: r.type,
          status: r.status,
          scope: r.scope,
          tools: r.tools?.map((t) => ({ name: t.name })),
        }) as Row,
    );
    save(CONNECTORS, seen);
  }
  return Object.entries(seen)
    .filter(([a]) => a !== account)
    .flatMap(([a, rows]) => rows.map((r) => ({ ...r, account: a, live: false })));
}

// The provider's connector groups as table rows: a Claude account's claude.ai connectors, or a provider's own apps (Codex's ChatGPT apps).
export const connectorRows = (groups: ConnectorGroup[]): Row[] =>
  groups.flatMap((g) =>
    g.connectors.map(
      (c): Row =>
        g.account
          ? { name: c.id, type: 'claudeai', status: c.status, account: g.account, live: false }
          : { name: c.name, type: 'app', status: c.status, source: g.label, connector: c, live: false },
    ),
  );

export function mcpRows(
  probed: McpServer[] | null,
  mcp: McpServer[],
  account: string,
  groups: ConnectorGroup[],
  connectors: boolean,
): Row[] {
  const merged: Row[] = merge(probed ?? [], mcp).map((r) => (r.type === 'claudeai' ? { ...r, account } : r));
  if (!connectors) return merged;
  const fetched = connectorRows(groups);
  const apps = fetched.filter((r) => r.connector);
  // Other accounts' claude.ai connectors belong to Claude chats only.
  if (!fetched.some((r) => r.account) && !merged.some((r) => r.type === 'claudeai')) return [...merged, ...apps];
  const other = connectorsByAccount(account, merged).filter(
    (o) => !merged.some((r) => r.name === o.name && r.account === o.account),
  );
  for (const c of fetched) {
    if (!c.account || c.account === account) continue;
    const i = other.findIndex((o) => o.account === c.account && o.name === c.name);
    if (i >= 0) other[i] = { ...other[i], status: c.status };
    else other.push(c);
  }
  return [...merged, ...other, ...apps];
}
