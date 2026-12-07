import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { CLAUDE_DIR } from './sessions/history.js';

// The Claude dir is read once when history.js first loads, maybe in an earlier test file: write into that one.
const root = CLAUDE_DIR;
const { claudeStrategy } = await import('./strategy.js');

const id = 'b7e2c0de-0000-4000-8000-strategytest';
afterAll(() => rmSync(path.join(root, 'projects', '-repo', `${id}.jsonl`), { force: true }));
const line = (o: object) => JSON.stringify(o);

describe('claude transcripts', () => {
  it('finds, tails, searches and reads the first commit of a saved chat', async () => {
    const dir = path.join(root, 'projects', '-repo');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.jsonl`);
    writeFileSync(
      file,
      [
        line({
          type: 'user',
          sessionId: id,
          cwd: '/repo',
          timestamp: '2026-11-01T10:00:00Z',
          message: { content: 'Add the zebra importer' },
        }),
        line({
          type: 'assistant',
          sessionId: id,
          cwd: '/repo',
          timestamp: '2026-11-01T10:01:00Z',
          message: {
            content: [
              { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'git commit -m "Add the store"' } },
            ],
          },
        }),
        line({
          type: 'user',
          sessionId: id,
          cwd: '/repo',
          timestamp: '2026-11-01T10:02:00Z',
          message: {
            content: [
              { type: 'tool_result', tool_use_id: 't1', content: '[main a1b2c3d] Add the store\n 1 file changed' },
            ],
          },
        }),
      ].join('\n'),
    );
    const t = claudeStrategy().transcripts;
    expect(t.path(id)).toBe(file);
    expect(t.path('missing')).toBeNull();
    expect(await t.tail(id)).toContain('zebra importer');
    expect(await t.tail('missing')).toBe('');
    expect((await t.search(['zebra'], 10)).map((h) => [h.sessionId, h.text])).toEqual([[id, 'Add the zebra importer']]);
    expect(await t.firstCommit(id)).toEqual({ hash: 'a1b2c3d', subject: 'Add the store' });
  });
});

describe('claude unattended', () => {
  it('turns the limits into a sandbox on the worktree that keeps .git and the config folder closed', () => {
    type Sandbox = {
      filesystem: { allowWrite: string[]; denyWrite: string[]; denyRead: string[] };
      network: { allowedDomains: string[] };
    };
    const { sandbox } = claudeStrategy().unattended.limits('/w/job', {
      allowWrite: ['/extra'],
      allowedDomains: ['pypi.org'],
    }) as { sandbox: Sandbox };
    expect(sandbox.filesystem.allowWrite).toEqual(['/w/job', os.tmpdir(), '/extra']);
    expect(sandbox.filesystem.denyWrite).toEqual(['/w/job/.git']);
    expect(sandbox.filesystem.denyRead).toContain(path.join(os.homedir(), '.ssh'));
    expect(sandbox.network.allowedDomains).toEqual(['pypi.org']);
  });
});

describe('claude connectors', () => {
  it('maps claude mcp list output into one group per account', async () => {
    const { connectorGroups, parseConnectors } = await import('./mcp/mcp.js');
    const stdout = [
      'Checking MCP server health...',
      '',
      'claude.ai Slack: https://mcp.slack.com/mcp - ✓ Connected',
      'claude.ai Notion: https://mcp.notion.com/mcp - ! Needs authentication',
      'claude.ai Asana: https://mcp.asana.com/sse - ✗ Failed to connect',
      'linear: npx -y mcp-remote https://mcp.linear.app/sse - ✓ Connected',
    ].join('\n');
    const groups = connectorGroups(
      { main: parseConnectors(stdout), alt: [] },
      { main: 'Personal', alt: 'Work', alt2: 'Account 3' },
    );
    expect(groups).toEqual([
      {
        label: 'Personal',
        account: 'main',
        connectors: [
          { id: 'claude.ai Slack', name: 'Slack', status: 'connected', enabled: true },
          { id: 'claude.ai Notion', name: 'Notion', status: 'needs-auth', enabled: true },
          { id: 'claude.ai Asana', name: 'Asana', status: 'failed', enabled: true },
        ],
      },
      { label: 'Work', account: 'alt', connectors: [] },
    ]);
    expect(claudeStrategy({ openrouter: true }).connectors).toBeNull();
  });
});
