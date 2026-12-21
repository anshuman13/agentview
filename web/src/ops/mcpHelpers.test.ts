import { describe, expect, it } from 'bun:test';
import type { ChatEvent } from '../../../shared/protocol';
import { argsOf, fieldsOf, initialValues, mcpCalls, merge, toolId, mcpSections } from './mcpHelpers';

describe('merge', () => {
  it('drops the probe error once the chat has the server connected', () => {
    const probed = [{ name: 'gw', status: 'needs-auth', scope: 'user', error: 'gw needs login (HTTP 401)' }];
    const live = JSON.parse(JSON.stringify([{ name: 'gw', status: 'connected', error: undefined }]));
    expect(merge(probed, live)[0]).toMatchObject({ status: 'connected', error: undefined, live: true, scope: 'user' });
  });
});

describe('mcpCalls', () => {
  it('groups MCP calls by server and pairs each with its result', () => {
    const use = (id: string, name: string): ChatEvent => ({
      id,
      kind: 'tool_use',
      name,
      input: { q: id },
      summary: name,
      at: 1,
    });
    const result = (toolUseId: string, isError: boolean): ChatEvent => ({
      id: `r${toolUseId}`,
      kind: 'tool_result',
      toolUseId,
      text: 'out',
      isError,
      at: 2,
    });
    const events = [
      use('a', 'mcp__claude_ai_Linear__get_issue'),
      use('b', 'Read'),
      use('c', 'mcp__claude_ai_Linear__list_issues'),
      use('d', 'mcp__agentview__set_status'),
      result('a', false),
      result('c', true),
    ];
    const linear = mcpCalls(events).get('claude_ai_Linear')!;
    expect(linear.errors).toBe(1);
    expect(linear.calls.map((c) => [c.tool, c.result?.isError])).toEqual([
      ['get_issue', false],
      ['list_issues', true],
    ]);
    expect(mcpCalls(events).has('agentview')).toBe(false);
    expect(toolId('claude.ai Linear', 'get_issue')).toBe('mcp__claude_ai_Linear__get_issue');
  });
});

describe('fieldsOf', () => {
  it('maps a tool input schema to form fields and back to arguments', () => {
    const fields = fieldsOf({
      properties: {
        sql: { type: 'string', description: 'SQL to run' },
        name: { type: 'string' },
        limit: { type: 'integer', default: 10 },
        verbose: { type: 'boolean' },
        order: { type: 'string', enum: ['asc', 'desc'] },
        filter: { type: 'object' },
        since: { type: ['string', 'null'] },
      },
      required: ['sql', 'order'],
    });
    expect(fields.map((f) => [f.name, f.kind, f.required])).toEqual([
      ['sql', 'long', true],
      ['name', 'text', false],
      ['limit', 'integer', false],
      ['verbose', 'bool', false],
      ['order', 'enum', true],
      ['filter', 'json', false],
      ['since', 'text', false],
    ]);
    const values = initialValues(fields);
    expect(values).toEqual({ sql: '', name: '', limit: '10', order: '"asc"', filter: '', since: '' });
    expect(() => argsOf(fields, values)).toThrow('sql is required');
    expect(argsOf(fields, { ...values, sql: 'select 1', verbose: true, filter: '{"a":1}' })).toEqual({
      sql: 'select 1',
      limit: 10,
      verbose: true,
      order: 'asc',
      filter: { a: 1 },
    });
    expect(() => argsOf(fields, { ...values, sql: 'x', limit: '1.5' })).toThrow('limit must be a whole number');
  });
});

describe('subtitleOf and mcpSections', () => {
  it('puts login and failed servers on top, then connected, then off', () => {
    const rows = [
      { name: 'a', status: 'connected' },
      { name: 'b', status: 'needs-auth' },
      { name: 'c', status: 'disabled' },
      { name: 'd', status: 'failed' },
    ];
    expect(mcpSections(rows).map(([s, l]) => [s, l.map((r) => r.name)])).toEqual([
      ['Needs attention', ['b', 'd']],
      ['Active', ['a']],
      ['Off', ['c']],
    ]);
  });
});
