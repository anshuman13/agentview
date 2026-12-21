import { afterAll, describe, expect, it, vi } from 'bun:test';

const reply = {
  config: { mcp_servers: { grafana: { command: 'mcp-grafana' }, off: { command: 'nope', enabled: false } } },
};
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const real = {
  './rpc.js': { ...(await import('./rpc.js')) },
  '../claude/mcp/mcp.js': { ...(await import('../claude/mcp/mcp.js')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(real)) vi.mock(name, () => mod);
});
vi.mock('./rpc.js', () => ({
  CodexRpc: { openQuiet: async () => ({ request: async () => reply, close: () => undefined }) },
  codexAdmin: async () => ({ request: async () => reply }),
}));
vi.mock('../claude/mcp/mcp.js', () => ({
  mcpCall: async (_cwd: string, name: string, def: { command?: string }, tool: string) => ({
    text: `${name} ${def.command} ${tool}`,
    isError: false,
  }),
  probeCached: async (
    _cwd: string,
    name: string,
    scope: string,
    def: { command?: string; env?: Record<string, string> },
  ) => ({ name, scope, command: def.command, chat: def.env?.AGENTVIEW_CHAT }),
}));
const { codexMcpCall, codexServers } = await import('./mcp.js');

describe('codexServers', () => {
  it('maps a config/read reply to server definitions and drops disabled servers', () => {
    const reply = {
      config: {
        mcp_servers: {
          grafana: {
            command: 'mcp-grafana',
            args: ['-t', 'stdio'],
            env: { GRAFANA_URL: 'https://g.example' },
            enabled: true,
          },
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
});

describe('codexMcpCall', () => {
  it('calls an enabled server and refuses a disabled or unknown one with 404', async () => {
    expect(await codexMcpCall('/repo', 'grafana', 'search', {})).toEqual({
      text: 'grafana mcp-grafana search',
      isError: false,
    });
    expect(await codexMcpCall('/repo', 'off', 'x', {})).toMatchObject({ status: 404 });
    expect(await codexMcpCall('/repo', 'nope', 'x', {})).toMatchObject({ status: 404 });
  });
});

const { addCodexServer, loginCodexServer, toggleCodexServer } = await import('./mcp.js');

const stubRpc = () => {
  const sent: Array<[string, unknown]> = [];
  return {
    sent,
    request: async (method: string, params?: unknown) => {
      sent.push([method, params]);
      return {} as any;
    },
  };
};

describe('codex MCP writes', () => {
  it('never writes the agentview server', async () => {
    const rpc = stubRpc();
    await expect(loginCodexServer(rpc, 'agentview')).rejects.toThrow();
    await expect(addCodexServer(rpc, 'agentview', { command: 'x' })).rejects.toThrow();
    await expect(toggleCodexServer(rpc, 'agentview', false)).rejects.toThrow();
    expect(rpc.sent).toEqual([]);
  });
});
