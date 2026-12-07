import { describe, expect, it } from 'bun:test';
import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { McpControl } from './mcpControl.js';

describe('add', () => {
  it('sends the servers to the process open after the settings read, not a cleared one', async () => {
    const sent: unknown[] = [];
    const q = {
      setMcpServers: async (servers: unknown) => {
        sent.push(servers);
        return { errors: {} };
      },
    } as unknown as Query;
    // The process exits while the settings are read, so the current one is gone and open() starts another.
    const mcp = new McpControl(
      () => '/tmp',
      () => null,
      () => q,
    );
    expect(await mcp.add('agentview-test-none', { command: 'true' })).toEqual({ error: undefined });
    expect(sent).toEqual([{ 'agentview-test-none': { command: 'true' } }]);
  });
});
