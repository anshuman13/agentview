import { describe, expect, it, vi } from 'bun:test';

const reply = { config: { mcp_servers: { grafana: { command: 'mcp-grafana' }, off: { command: 'nope', enabled: false } } } };
vi.mock('./rpc.js', () => ({ CodexRpc: { openQuiet: async () => ({ request: async () => reply, close: () => {} }) }, codexAdmin: async () => ({ request: async () => reply }) }));
vi.mock('../claude/mcp.js', () => ({ mcpCall: async (_cwd: string, name: string, def: { command?: string }, tool: string) => ({ text: `${name} ${def.command} ${tool}`, isError: false }), probeCached: async (_cwd: string, name: string, scope: string, def: { command?: string; env?: Record<string, string> }) => ({ name, scope, command: def.command, chat: def.env?.AGENTVIEW_CHAT }) }));
const { codexConfigEntries, codexMcpCall, codexMcpProbe, codexServers } = await import('./mcp.js');

describe('codexServers', () => {
  it('maps a config/read reply to server definitions and drops disabled servers', () => {
    const reply = {
      config: {
        mcp_servers: {
          grafana: { command: 'mcp-grafana', args: ['-t', 'stdio'], env: { GRAFANA_URL: 'https://g.example' }, enabled: true },
          remote: { url: 'https://mcp.example/mcp', http_headers: { 'x-key': 'k' } },
          off: { command: 'nope', enabled: false },
        },
      },
    };
    expect(codexServers(reply)).toEqual({
      grafana: { command: 'mcp-grafana', args: ['-t', 'stdio'], env: { GRAFANA_URL: 'https://g.example' } },
      remote: { type: 'http', url: 'https://mcp.example/mcp', headers: { 'x-key': 'k' } },
    });
  });
  it('is empty when the config has no servers', () => {
    expect(codexServers({ config: {} })).toEqual({});
  });
});

describe('codexMcpProbe', () => {
  it('probes the agentview server besides the config servers', async () => {
    expect(await codexMcpProbe('/repo')).toEqual([
      { name: 'agentview', scope: 'codex', command: process.execPath, chat: 'mcp-probe' },
      { name: 'grafana', scope: 'codex', command: 'mcp-grafana', chat: undefined },
    ]);
  });
});

describe('codexConfigEntries', () => {
  it('lists every configured server, disabled ones too', () => {
    const reply = { config: { mcp_servers: { grafana: { command: 'mcp-grafana', args: ['-t', 'stdio'], env: { K: 'v' } }, remote: { url: 'https://mcp.example/mcp' }, off: { command: 'nope', enabled: false } } } };
    expect(codexConfigEntries(reply)).toEqual([
      { name: 'grafana', scope: 'user', type: 'stdio', command: 'mcp-grafana -t stdio', env: ['K'] },
      { name: 'remote', scope: 'user', type: 'http', command: 'https://mcp.example/mcp', env: undefined },
      { name: 'off', scope: 'user', type: 'stdio', command: 'nope', env: undefined },
    ]);
  });
});

describe('codexMcpCall', () => {
  it('calls an enabled server and refuses a disabled or unknown one with 404', async () => {
    expect(await codexMcpCall('/repo', 'grafana', 'search', {})).toEqual({ text: 'grafana mcp-grafana search', isError: false });
    expect(await codexMcpCall('/repo', 'off', 'x', {})).toMatchObject({ status: 404 });
    expect(await codexMcpCall('/repo', 'nope', 'x', {})).toMatchObject({ status: 404 });
  });
});
