import { MCP_BAD } from '../../../shared/protocol';
import type { Row } from './mcpHelpers';

// What the MCP detail page shows for a server, shared with Android McpLogic.kt and pinned by shared/fixtures/mcp-detail.json.
export type McpDetailState = {
  login: 'claudeai' | 'oauth' | null; // Needs login: claude.ai connectors log in on claude.ai, local servers through their own OAuth page
  reconnect: boolean;
  toggle: 'enable' | 'disable' | null;
  use: boolean; // Add to chat: loaded and connected in this chat
  manage: boolean; // Manage on claude.ai: a signed-in claude.ai connector
  showError: boolean;
  inChat: 'Loaded' | 'Not loaded';
  noTools: { title: string; hint: string | null };
};

export function mcpDetailState(row: Row, can: { edit: boolean; connectors: boolean }): McpDetailState {
  const live = Boolean(row.live);
  const needsAuth = row.status === 'needs-auth';
  return {
    login: can.edit && needsAuth && !row.connector ? (row.type === 'claudeai' ? 'claudeai' : 'oauth') : null,
    reconnect: live && MCP_BAD.includes(row.status),
    toggle: can.edit && live ? (row.status === 'disabled' ? 'enable' : 'disable') : null,
    use: live && row.status === 'connected',
    manage: can.connectors && row.type === 'claudeai' && !needsAuth,
    showError: Boolean(row.error) && (live || !needsAuth),
    inChat: live ? 'Loaded' : 'Not loaded',
    noTools:
      row.status === 'connected'
        ? { title: 'No tools reported', hint: null }
        : { title: 'No tools yet', hint: needsAuth ? 'Connect to load them' : 'They load once the server connects' },
  };
}
