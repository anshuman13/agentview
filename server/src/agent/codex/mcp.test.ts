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
const { codexConfigEntries, codexMcpCall, codexMcpProbe, codexServers } = await import('./mcp.js');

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
  it('is empty when the config has no servers', () => {
    expect(codexServers({ config: {} })).toEqual({});
  });
});

describe('codexMcpProbe', () => {
  it('probes the agentview server besides the config servers', async () => {
    expect<unknown>(await codexMcpProbe('/repo')).toEqual([
      { name: 'agentview', scope: 'codex', command: process.execPath, chat: 'mcp-probe' },
      { name: 'grafana', scope: 'codex', command: 'mcp-grafana', chat: undefined },
    ]);
  });
});

describe('codexConfigEntries', () => {
  it('lists every configured server, disabled ones too', () => {
    const reply = {
      config: {
        mcp_servers: {
          grafana: { command: 'mcp-grafana', args: ['-t', 'stdio'], env: { K: 'v' } },
          remote: { url: 'https://mcp.example/mcp' },
          off: { command: 'nope', enabled: false },
        },
      },
    };
    expect(codexConfigEntries(reply)).toEqual([
      { name: 'grafana', scope: 'user', type: 'stdio', command: 'mcp-grafana -t stdio', env: ['K'] },
      { name: 'remote', scope: 'user', type: 'http', command: 'https://mcp.example/mcp', env: undefined },
      { name: 'off', scope: 'user', type: 'stdio', command: 'nope', env: undefined },
    ]);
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

const { addCodexServer, loginCodexServer, serverEdits, toggleCodexServer } = await import('./mcp.js');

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
  it('adds a stdio server with one batch write, then reloads', async () => {
    const rpc = stubRpc();
    await addCodexServer(rpc, 'grafana', { command: 'mcp-grafana', args: ['-t', 'stdio'], env: { K: 'v' } });
    expect(rpc.sent).toEqual([
      [
        'config/batchWrite',
        {
          edits: [
            { keyPath: 'mcp_servers.grafana.command', value: 'mcp-grafana', mergeStrategy: 'upsert' },
            { keyPath: 'mcp_servers.grafana.args', value: ['-t', 'stdio'], mergeStrategy: 'upsert' },
            { keyPath: 'mcp_servers.grafana.env', value: { K: 'v' }, mergeStrategy: 'upsert' },
            { keyPath: 'mcp_servers.grafana.enabled', value: true, mergeStrategy: 'upsert' },
          ],
        },
      ],
      ['config/mcpServer/reload', undefined],
    ]);
  });
  it('writes the url and headers of an http server', () => {
    expect(
      serverEdits('remote', { type: 'http', url: 'https://mcp.example/mcp' }).map((e) => [e.keyPath, e.value]),
    ).toEqual([
      ['mcp_servers.remote.url', 'https://mcp.example/mcp'],
      ['mcp_servers.remote.enabled', true],
    ]);
  });
  it('toggles a server through its enabled key, then reloads', async () => {
    const rpc = stubRpc();
    await toggleCodexServer(rpc, 'grafana', false);
    expect(rpc.sent).toEqual([
      ['config/value/write', { keyPath: 'mcp_servers.grafana.enabled', value: false, mergeStrategy: 'upsert' }],
      ['config/mcpServer/reload', undefined],
    ]);
  });
  it('starts an OAuth login and returns its URL', async () => {
    const rpc = {
      sent: [] as unknown[],
      request: async (method: string, params?: unknown) => {
        rpc.sent.push([method, params]);
        return { authorizationUrl: 'https://auth.example/x' } as any;
      },
    };
    expect(await loginCodexServer(rpc, 'linear', 't1')).toEqual({ authUrl: 'https://auth.example/x' });
    expect(rpc.sent).toEqual([['mcpServer/oauth/login', { name: 'linear', threadId: 't1' }]]);
  });
  it('never writes the agentview server', async () => {
    const rpc = stubRpc();
    await expect(loginCodexServer(rpc, 'agentview')).rejects.toThrow();
    await expect(addCodexServer(rpc, 'agentview', { command: 'x' })).rejects.toThrow();
    await expect(toggleCodexServer(rpc, 'agentview', false)).rejects.toThrow();
    expect(rpc.sent).toEqual([]);
  });
});
