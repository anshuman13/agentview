import { describe, expect, it } from 'bun:test';
import { buildAgents } from './agents';
import type { AgentEvent, ChatEvent } from '../../../shared/protocol';

const use = (id: string, input: Record<string, unknown>, at: number, parent?: string): ChatEvent => ({
  id,
  kind: 'tool_use',
  name: 'Agent',
  input,
  summary: '',
  at,
  ...(parent && { parent }),
});
const info = (toolUseId: string, patch: Partial<AgentEvent>): ChatEvent => ({
  id: `${toolUseId}:agent`,
  kind: 'agent',
  toolUseId,
  description: '',
  subagentType: 'Explore',
  model: 'claude-opus-5-5',
  background: true,
  prompt: 'Find docs',
  status: 'running',
  startedAt: 1,
  endedAt: null,
  progress: null,
  usage: null,
  at: 1,
  ...patch,
});

describe('buildAgents', () => {
  it('trusts an ended task over a missing tool result, and tracks the last activity', () => {
    const events: ChatEvent[] = [
      use('a1', { description: 'Killed' }, 1),
      info('a1', { status: 'stopped', endedAt: 5 }),
      use('a2', { description: 'Quiet' }, 1),
      info('a2', {}),
      { id: 's1', kind: 'tool_use', name: 'Read', input: { file_path: 'a.md' }, summary: '', at: 7, parent: 'a2' },
    ];
    const agents = buildAgents(events);
    expect(agents.map((a) => [a.id, a.status, a.endedAt])).toEqual([
      ['a1', 'stopped', 5],
      ['a2', 'running', null],
    ]);
    expect(agents[1].lastAt).toBe(7);
  });
});

describe('agent start outside the loaded events', () => {
  // A long agent's Agent call scrolls out of the loaded window; its start then came from the first loaded step, so
  // the pane read 18s, then 30s, for an agent that had run for minutes.
  const steps: ChatEvent[] = [
    { id: 's1', kind: 'tool_use', name: 'Read', input: { file_path: 'a.ts' }, summary: '', at: 300_000, parent: 'a1' },
    { id: 's2', kind: 'tool_use', name: 'Read', input: { file_path: 'b.ts' }, summary: '', at: 312_000, parent: 'a1' },
  ];
  const live = [{ id: 'a1', description: 'Survey the docs', type: 'Explore', startedAt: 60_000 }];

  it('keeps its own start when it is the earlier one', () => {
    const own: ChatEvent[] = [use('a1', { description: 'Survey' }, 50_000), ...steps];
    expect(buildAgents(own, undefined, live)[0].startedAt).toBe(50_000);
  });
});
