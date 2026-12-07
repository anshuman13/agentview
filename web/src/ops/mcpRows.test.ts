import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import type { ConnectorGroup, McpServer } from '../../../shared/protocol';
import { stubGlobal, unstubAllGlobals } from '../../../testing';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

const data = new Map<string, string>();
stubGlobal('localStorage', {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
});
const { mcpRows } = await import('./mcpRows');

const claude: ConnectorGroup[] = [
  {
    label: 'Personal',
    account: 'main',
    connectors: [{ id: 'claude.ai Slack', name: 'Slack', status: 'connected', enabled: true }],
  },
  {
    label: 'Work',
    account: 'alt',
    connectors: [{ id: 'claude.ai Linear', name: 'Linear', status: 'needs-auth', enabled: true }],
  },
];
const live: McpServer[] = [
  { name: 'claude.ai Slack', status: 'connected', type: 'claudeai' },
  { name: 'grafana', status: 'connected', scope: 'user' },
];

describe('mcpRows', () => {
  beforeEach(() => data.clear());

  it("adds the other accounts' claude.ai connectors to a Claude chat", () => {
    const rows = mcpRows([], live, 'main', claude, true);
    expect(rows.map((r) => [r.name, r.account ?? '', r.status])).toEqual([
      ['claude.ai Slack', 'main', 'connected'],
      ['grafana', '', 'connected'],
      ['claude.ai Linear', 'alt', 'needs-auth'],
    ]);
  });

  it('shows Codex apps and no cached claude.ai connectors in a Codex chat', () => {
    mcpRows([], live, 'main', claude, true);
    const apps: ConnectorGroup[] = [
      { label: 'ChatGPT apps', connectors: [{ id: 'gmail', name: 'Gmail', status: 'off', enabled: false }] },
    ];
    const rows = mcpRows([], [{ name: 'grafana', status: 'connected', scope: 'codex' }], 'main', apps, true);
    expect(rows.map((r) => [r.name, r.connector?.id ?? '', r.status])).toEqual([
      ['grafana', '', 'connected'],
      ['Gmail', 'gmail', 'off'],
    ]);
  });

  it('leaves connectors out when the provider has none', () => {
    expect(mcpRows([], live, 'main', claude, false).map((r) => r.name)).toEqual(['claude.ai Slack', 'grafana']);
  });
});
