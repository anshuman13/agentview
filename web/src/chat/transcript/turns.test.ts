import { describe, expect, it } from 'bun:test';
import { buildTurns, createTurnsBuilder } from './turns';
import type { ChatEvent } from '../../../../shared/protocol';

let n = 0;
const at = () => ++n;
const user = (text: string): ChatEvent => ({ id: `u${at()}`, kind: 'user', text, at: n });
const say = (text: string): ChatEvent => ({ id: `a${at()}`, kind: 'assistant', text, streaming: false, at: n });
const status = (input: Record<string, unknown>): ChatEvent => ({
  id: `s${at()}`,
  kind: 'tool_use',
  name: 'mcp__agentview__set_status',
  input,
  summary: '',
  at: n,
});
const tool = (name: string, input: Record<string, unknown> = {}, parent?: string): ChatEvent => ({
  id: `t${at()}`,
  kind: 'tool_use',
  name,
  input,
  summary: name,
  at: n,
  parent,
});
const result = (use: ChatEvent, text = 'ok', isError = false): ChatEvent => ({
  id: `r${at()}`,
  kind: 'tool_result',
  toolUseId: use.id,
  text,
  isError,
  at: n,
});

describe('buildTurns', () => {
  it('makes one turn per prompt with its last reply', () => {
    const read = tool('Read', { file_path: '/w/a.ts' });
    const { turns } = buildTurns([
      user('fix it'),
      say('Looking'),
      read,
      result(read),
      say('Fixed. Commit?'),
      user('yes'),
    ]);
    expect(turns.map((t) => [t.prompt, t.reply?.text])).toEqual([
      ['fix it', 'Fixed. Commit?'],
      ['yes', undefined],
    ]);
  });

  it('collects files and failed commands from tool events', () => {
    const e1 = tool('Edit', { file_path: '/w/a.ts', old_string: 'x', new_string: 'y\nz' });
    const e2 = tool('Edit', { file_path: '/w/a.ts', old_string: 'q', new_string: 'r' });
    const bad = tool('Edit', { file_path: '/w/b.ts', old_string: 'q', new_string: 'r' });
    const test = tool('Bash', { command: 'npm test', description: 'Run the tests' });
    const { turns } = buildTurns([
      user('go'),
      e1,
      result(e1),
      e2,
      result(e2),
      bad,
      result(bad, 'String not found', true),
      test,
      result(test, 'Exit code 1\nFAIL src/a.test.ts', true),
    ]);
    const t = turns[0];
    expect(t.files).toEqual([{ path: '/w/a.ts', add: 3, del: 2 }]);
    expect(t.commands.map((c) => c.error)).toEqual(['FAIL src/a.test.ts']);
  });

  it('shows a denied tool as denied, not failed', () => {
    const push = tool('Bash', { command: 'git push', description: 'Push to main' });
    const edit = tool('Edit', { file_path: '/w/a.ts', old_string: 'x', new_string: 'y' });
    const fable = tool('Agent', { subagent_type: 'big-bro', description: 'Check the design' });
    const { turns } = buildTurns([
      user('go'),
      push,
      result(push, "The user doesn't want to proceed with this tool use. The tool use was rejected.", true),
      edit,
      result(edit, 'User denied this action in the AgentView UI.', true),
      fable,
      result(fable, 'aborted', true),
    ]);
    const t = turns[0];
    expect(t.commands).toEqual([{ id: push.id, label: 'Push to main', done: true, denied: true }]);
    expect(t.files).toEqual([]);
  });
});

describe('createTurnsBuilder', () => {
  it('matches a full rebuild while a chat streams, and reuses untouched turns on the fast path', () => {
    const build = createTurnsBuilder();
    const u1 = user('fix it');
    const bash = tool('Bash', { command: 'git commit -m x' });
    const res = result(bash, '[main abc1234] x');
    const a1 = say('Looking');
    const a2 = { ...say('Done'), streaming: true } as ChatEvent;
    const a2b = { ...a2, text: 'Done. Commit?' } as ChatEvent;
    const blank = { ...a2, text: '  ' } as ChatEvent;
    const u2 = user('yes');
    const base = [u1, bash, res];
    const steps: ChatEvent[][] = [
      [u1],
      base,
      [...base, a1],
      [...base, a1, a2],
      [...base, a1, a2b],
      [...base, a1, blank],
      [...base, a1, a2b],
      [...base, a1, a2b],
      [...base, a1, a2b, u2],
      [...base, a1, a2b, u2, say('ok')],
      [...base, a1, a2b, u2, say('ok'), status({ done: 'pushed' })],
      [...base, a1],
      [u2, say('elsewhere')],
      [],
      [...base, a1, a2],
    ];
    for (const events of steps) expect(build(events)).toEqual(buildTurns(events));

    const first = [u1, say('one'), user('two'), tool('Read', { file_path: '/w/b.ts' }), a1];
    const before = build(first);
    const replaced = [...first.slice(0, -1), a2];
    const after = build(replaced);
    expect(after).toEqual(buildTurns(replaced));
    expect(after.turns[0]).toBe(before.turns[0]);
    expect(after.turns[1]).not.toBe(before.turns[1]);
    const grown = [...replaced.slice(0, -1), a2b, u2];
    const grew = build(grown);
    expect(grew).toEqual(buildTurns(grown));
    expect(grew.turns[0]).toBe(before.turns[0]);
  });

  it('rebuilds when the tail has a tool result, events are prepended or the list shrinks', () => {
    const build = createTurnsBuilder();
    const bash = tool('Bash', { command: 'ls' });
    const events = [user('go'), bash, say('hi')];
    build(events);
    const withResult = [...events, result(bash, 'out', true)];
    expect(build(withResult)).toEqual(buildTurns(withResult));
    const paged = [user('older'), say('before'), ...withResult];
    expect(build(paged)).toEqual(buildTurns(paged));
    expect(build(paged.slice(0, 4))).toEqual(buildTurns(paged.slice(0, 4)));
  });
});
