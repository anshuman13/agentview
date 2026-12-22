import { describe, expect, it } from 'bun:test';
import { cacheFrom, historyFrom } from './transcript.js';
import { toolUseEvent } from '../../steps.js';
import { editCount } from '../../../../../shared/workspace/edits.js';

const msg = (uuid: string, type: string, content: unknown) =>
  ({
    type,
    uuid,
    session_id: 's',
    parent_tool_use_id: null,
    timestamp: '2026-10-15T10:00:00Z',
    message: { content },
  }) as never;
const history = () => [
  msg('u1', 'user', 'first question'),
  msg('a1', 'assistant', [
    { type: 'text', text: 'thinking' },
    { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } },
  ]),
  msg('u2', 'user', [{ type: 'tool_result', tool_use_id: 't1', content: 'a b' }]),
  msg('a2', 'assistant', [{ type: 'text', text: 'done' }]),
  msg('u3', 'user', 'second question'),
];

describe('historyFrom ids', () => {
  it('gives the same ids on every rebuild and never repeats one', () => {
    const a = historyFrom(history()).events.map((e) => e.id);
    const b = historyFrom(history()).events.map((e) => e.id);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
    expect(a).toContain('u1:0');
    expect(a).toContain('t1');
    expect(a).toContain('a2:result');
  });
});

it('leaves out the note Claude Code adds after shrinking a picture', () => {
  const said = (uuid: string, content: string) => ({ type: 'user', uuid, message: { role: 'user', content } });
  const { events } = historyFrom([
    said(
      'n1',
      '[Image: original 2880x1800, displayed at 2420x1512. Multiply coordinates by 1.19 to map to original image.]',
    ),
    said('n2', '[Image: /tmp/a.png] look at this'),
  ] as never);
  expect(events.map((e) => e.id).filter((id) => id.endsWith(':0'))).toEqual(['n2:0']);
});

describe('clipInput', () => {
  const file = Array.from({ length: 500 }, (_, i) => `line ${i} ${'x'.repeat(20)}`).join('\n');

  it('cuts long strings and keeps the edit line count exact', () => {
    const full = editCount('Write', { file_path: 'a.ts', content: file });
    const e = toolUseEvent('t', 'Write', { file_path: 'a.ts', content: file }, 0) as Extract<
      ReturnType<typeof toolUseEvent>,
      { kind: 'tool_use' }
    >;
    expect((e.input.content as string).length).toBeLessThan(5000);
    expect(e.input.content).toMatch(/… \d+ more lines$/);
    expect(editCount('Write', e.input)).toEqual(full);
    const edit = toolUseEvent(
      't',
      'Edit',
      { file_path: 'a.ts', old_string: file, new_string: `${file}\nmore` },
      0,
    ) as typeof e;
    expect(editCount('Edit', edit.input)).toEqual(editCount('Edit', { old_string: file, new_string: `${file}\nmore` }));
    const ended = toolUseEvent('t', 'Write', { file_path: 'a.ts', content: `${file}\n` }, 0) as typeof e;
    expect(editCount('Write', ended.input)).toEqual({ add: 500, del: 0 });
  });
});

describe('cacheFrom', () => {
  it('reads the token counts and picks the ttl from the cache creation', () => {
    expect(
      cacheFrom(
        {
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 20,
          cache_creation: { ephemeral_1h_input_tokens: 20 },
        },
        5,
        null,
      ),
    ).toEqual({ at: 5, ttlMs: 3_600_000, readTokens: 100, writeTokens: 20 });
    expect(cacheFrom({ cache_creation: { ephemeral_5m_input_tokens: 3 } }, 5, null)).toEqual({
      at: 5,
      ttlMs: 300_000,
      readTokens: 0,
      writeTokens: 0,
    });
  });
});

describe('stopped workflow runs', () => {
  const run = {
    runId: 'wf_1',
    agents: [
      { key: 'k', agentId: 'a', label: 'gate', phase: 'Build', status: 'running' as const, result: '', msgs: [] },
    ],
  };
  const msgs = (stop: string) => [
    msg('u1', 'user', 'go'),
    msg('a1', 'assistant', [{ type: 'tool_use', id: 'w1', name: 'Workflow', input: { name: 'build' } }]),
    msg('u2', 'user', [
      { type: 'tool_result', tool_use_id: 'w1', content: 'Workflow launched in background. Task ID: t9\nRun ID: wf_1' },
    ]),
    msg('a2', 'assistant', [{ type: 'tool_use', id: 's1', name: 'TaskStop', input: { task_id: 't9' } }]),
    msg('u3', 'user', [{ type: 'tool_result', tool_use_id: 's1', content: stop }]),
  ];
  const agent = (stop: string) => historyFrom(msgs(stop), {}, [run]).events.find((e) => e.kind === 'agent');

  it('ends the open agents of a run its TaskStop stopped', () => {
    expect(agent('{"message":"Successfully stopped task: t9 (build)"}')).toMatchObject({ status: 'stopped' });
  });

  it('leaves a run running when the stop was for another task', () => {
    expect(agent('{"message":"Successfully stopped task: t8 (other)"}')).toMatchObject({ status: 'running' });
  });
});
