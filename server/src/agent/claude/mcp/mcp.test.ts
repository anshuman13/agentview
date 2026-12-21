import { describe, expect, it } from 'bun:test';
import { approved, authError, configDefs, mcpFrom, probeOne } from './mcp.js';

describe('mcpFrom', () => {
  it('keeps the details from mcpServerStatus and drops secrets', () => {
    const [s] = mcpFrom([
      {
        name: 'shop',
        status: 'connected',
        scope: 'user',
        serverInfo: { name: 'toolbox', version: '0.9.0' },
        config: { type: 'stdio', command: 'toolbox', args: ['--stdio'], env: { POSTGRES_PASSWORD: 'hunter2' } },
        tools: [{ name: 'execute_sql', description: 'Run SQL', annotations: { readOnly: true } }],
      },
    ]);
    expect(s).toEqual({
      name: 'shop',
      status: 'connected',
      scope: 'user',
      type: 'stdio',
      command: 'toolbox --stdio',
      env: ['POSTGRES_PASSWORD'],
      version: '0.9.0',
      error: undefined,
      tools: [{ name: 'execute_sql', description: 'Run SQL', readOnly: true, destructive: undefined }],
    });
    expect(JSON.stringify(s)).not.toContain('hunter2');
  });
});

describe('configDefs', () => {
  it('lets local override project override user', () => {
    const user = {
      mcpServers: { a: { command: 'user-a' }, b: { url: 'https://b' } },
      projects: { '/repo': { mcpServers: { a: { command: 'local-a' } } } },
    };
    const repo = { mcpServers: { a: { command: 'project-a' }, c: { command: 'c' } } };
    expect(configDefs(user, repo, '/repo')).toEqual([
      { name: 'a', scope: 'local', def: { command: 'local-a' } },
      { name: 'b', scope: 'user', def: { url: 'https://b' } },
      { name: 'c', scope: 'project', def: { command: 'c' } },
    ]);
  });
});

describe('probeOne', () => {
  it('turns an auth failure into needs-auth and anything else into failed', async () => {
    const auth = await probeOne('gw', 'user', { url: 'https://gw' }, '/repo', async () => {
      throw new Error('gw needs auth in Claude (HTTP 401)');
    });
    expect(auth).toMatchObject({ status: 'needs-auth', type: 'http', error: expect.stringContaining('401') });
    const dead = await probeOne('x', 'user', { command: 'nope' }, '/repo', async () => {
      throw new Error('x exited (127)');
    });
    expect(dead).toMatchObject({ status: 'failed', error: 'x exited (127)' });
    expect(dead.ms).toBeUndefined();
    expect(authError('Unauthorized')).toBe(true);
  });
});

describe('approved', () => {
  it('runs project servers only when Claude Code approves them', () => {
    expect(approved('a', [{}, { enabledMcpjsonServers: ['a'] }])).toBe(true);
    expect(approved('b', [{ enabledMcpjsonServers: ['a'] }])).toBe(false);
    expect(approved('b', [{ enableAllProjectMcpServers: true }])).toBe(true);
    expect(approved('a', [{ enableAllProjectMcpServers: true }, { disabledMcpjsonServers: ['a'] }])).toBe(false);
    expect(approved('a', [{ enabledMcpjsonServers: 'a' }])).toBe(false);
  });
});
