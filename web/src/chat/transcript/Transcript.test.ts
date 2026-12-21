import { describe, expect, it } from 'bun:test';
import { buildTranscript, createTranscriptBuilder, exploreLabel, exploreRuns } from './rows/steps';
import type { ChatEvent } from '../../../../shared/protocol';

let n = 0;
const at = () => ++n;
const tool = (name: string, input: Record<string, unknown>): ChatEvent => ({
  id: `t${at()}`,
  kind: 'tool_use',
  name,
  input,
  summary: name,
  at: n,
});
const result = (toolUseId: string, text = 'ok', isError = false): ChatEvent => ({
  id: `r${at()}`,
  kind: 'tool_result',
  toolUseId,
  text,
  isError,
  at: n,
});
const say = (text: string): ChatEvent => ({ id: `a${at()}`, kind: 'assistant', text, streaming: false, at: n });
const user = (text: string): Extract<ChatEvent, { kind: 'user' }> => ({ id: `u${at()}`, kind: 'user', text, at: n });
const edit = (file: string, oldText: string, newText: string) =>
  tool('Edit', { file_path: file, old_string: oldText, new_string: newText });

describe('buildTranscript', () => {
  it('merges consecutive edits of the same file and sums their counts', () => {
    const e1 = edit('/w/app/a.ts', 'x', 'y\nz');
    const e2 = edit('/w/app/a.ts', '', 'w');
    const items = buildTranscript([user('go'), e1, result(e1.id), e2, result(e2.id), say('Done')]);
    expect(items.map((i) => i.kind)).toEqual(['user', 'file', 'assistant']);
    expect(items[1]).toMatchObject({ kind: 'file', path: '/w/app/a.ts', count: { add: 3, del: 1 } });
  });

  it('keeps edits apart when another step or file sits between them', () => {
    const items = buildTranscript([
      edit('/w/app/a.ts', 'x', 'y'),
      tool('Read', { file_path: '/w/app/b.ts' }),
      edit('/w/app/a.ts', 'x', 'y'),
      edit('/w/app/b.ts', '', 'q'),
    ]);
    expect(items.map((i) => i.kind)).toEqual(['file', 'step', 'file', 'file']);
  });

  it('turns sub-agent calls into agent rows, hides the status tool and skips empty replies', () => {
    const task = tool('Task', { description: 'Health check', subagent_type: 'Explore' });
    const items = buildTranscript([
      tool('mcp__agentview__set_status', { text: 'x' }),
      task,
      say('  '),
      result(task.id, 'report'),
    ]);
    expect(items.map((i) => i.kind)).toEqual(['agent']);
    expect(items[0]).toMatchObject({ kind: 'agent', result: { text: 'report' } });
  });
});

describe('subagent steps', () => {
  it('nests steps under the agent that ran them and keeps them out of the main list', () => {
    const agent = tool('Agent', { description: 'Survey docs', subagent_type: 'Explore' });
    const read: ChatEvent = { ...tool('Read', { file_path: '/w/app/a.md' }), parent: agent.id } as ChatEvent;
    const done: ChatEvent = { ...result(read.id), parent: agent.id } as ChatEvent;
    const items = buildTranscript([user('go'), agent, read, done, result(agent.id, 'report')]);
    expect(items.map((i) => i.kind)).toEqual(['user', 'agent']);
    const row = items[1] as Extract<(typeof items)[number], { kind: 'agent' }>;
    expect(row.result?.text).toBe('report');
    expect(row.steps).toMatchObject([{ kind: 'step', use: { name: 'Read' }, result: { text: 'ok' } }]);
  });
});

describe('createTranscriptBuilder', () => {
  it('matches a full rebuild while a chat streams, and reuses untouched items on the fast path', () => {
    const build = createTranscriptBuilder();
    const u = user('go');
    const read = tool('Read', { file_path: '/w/a.ts' });
    const res = result(read.id);
    const a1 = say('one');
    const a2 = { ...say('two'), streaming: true };
    const a2b = { ...a2, text: 'two and more' } as ChatEvent;
    const blank = { ...a2, text: ' ' } as ChatEvent;
    const u2 = user('next');
    const other = [user('elsewhere'), say('x')];
    const steps: ChatEvent[][] = [
      [u],
      [u, read],
      [u, read, res],
      [u, read, res, a1],
      [u, read, res, a1, a2],
      [u, read, res, a1, a2b],
      [u, read, res, a1, a2b, u2],
      [u, read, res, a1, a2b, u2, say('three')],
      [u, read, res, a1, blank],
      [u, read, res, a1, a2b],
      [u, read, res, a1, a2b],
      [u, read, res, a1],
      [...other],
      [u, ...other],
    ];
    for (const events of steps) expect(build(events)).toEqual(buildTranscript(events));
    const base = [u, read, res, a1, a2];
    const before = build(base);
    const after = build([...base.slice(0, -1), a2b]);
    expect(after).toEqual(buildTranscript([...base.slice(0, -1), a2b]));
    after.slice(0, -1).forEach((it, i) => expect(it).toBe(before[i]));
    expect(after.at(-1)).not.toBe(before.at(-1));
  });

  it('rebuilds when the tail has a tool result or earlier events change', () => {
    const build = createTranscriptBuilder();
    const read = tool('Read', { file_path: '/w/a.ts' });
    const a = say('hi');
    const first = [user('go'), read, a];
    build(first);
    const withResult = [...first, result(read.id)];
    expect(build(withResult)).toEqual(buildTranscript(withResult));
    const paged = [user('older'), ...withResult];
    expect(build(paged)).toEqual(buildTranscript(paged));
    const swapped = [...paged.slice(0, 2), say('changed'), ...paged.slice(3)];
    expect(build(swapped)).toEqual(buildTranscript(swapped));
    expect(build([])).toEqual([]);
  });
});

describe('exploreRuns', () => {
  it('folds runs of 3 or more finished reads and searches', () => {
    const steps = [
      tool('Read', { file_path: '/w/a.ts' }),
      tool('Grep', { pattern: 'x' }),
      tool('Read', { file_path: '/w/c.ts' }),
    ];
    const bash = tool('Bash', { command: 'ls' });
    const pair = [tool('Read', { file_path: '/w/e.ts' }), tool('Glob', { pattern: '*' })];
    const open = tool('Read', { file_path: '/w/g.ts' });
    const items = buildTranscript([
      ...steps.flatMap((s) => [s, result(s.id)]),
      bash,
      result(bash.id),
      ...pair.flatMap((s) => [s, result(s.id)]),
      open,
    ]);
    const runs = exploreRuns(items);
    expect([...runs.keys()]).toEqual([steps[0].id]);
    expect(runs.get(steps[0].id)!.map((s) => s.id)).toEqual(steps.map((s) => s.id));
    expect(exploreLabel(runs.get(steps[0].id)!)).toBe('2 files, 1 search');
  });
});
