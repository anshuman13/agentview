import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { buildTranscript, createTranscriptBuilder, docCards } from './steps';
import { createFoldBuilder, foldTurns, type FoldRow } from './workFold';
import type { ChatEvent } from '../../../../../shared/protocol';

let n = 0;
const at = () => (n += 1000);
const user = (text: string): ChatEvent => ({ id: `u${at()}`, kind: 'user', text, at: n });
const say = (text: string): Extract<ChatEvent, { kind: 'assistant' }> => ({
  id: `a${at()}`,
  kind: 'assistant',
  text,
  streaming: false,
  at: n,
});
const tool = (name: string, input: Record<string, unknown> = {}): ChatEvent => ({
  id: `t${at()}`,
  kind: 'tool_use',
  name,
  input,
  summary: name,
  at: n,
});
const result = (toolUseId: string, isError = false, text = 'ok'): ChatEvent => ({
  id: `r${at()}`,
  kind: 'tool_result',
  toolUseId,
  text,
  isError,
  at: n,
});
const done = (usd: number): ChatEvent => ({
  id: `d${at()}`,
  kind: 'result',
  text: '',
  tokens: { model: 'gpt-6-luna', input: 0, cachedInput: 0, cacheWrite: 0, output: usd * 2e6, reasoning: 0 },
  isError: false,
  at: n,
});
const fold = (events: ChatEvent[]): FoldRow[] => foldTurns(buildTranscript(events), events);
const kinds = (rows: FoldRow[]) => rows.map((r) => (r.kind === 'fold' ? 'fold' : r.it.kind));

describe('createFoldBuilder', () => {
  const setup = () => {
    const build = createTranscriptBuilder();
    const folds = createFoldBuilder();
    return (events: ChatEvent[]) => folds(build(events), events);
  };

  it('keeps every earlier row when a token lands in the last reply', () => {
    const run = setup();
    const t = tool('Bash');
    const first = [user('one'), t, say('a'), user('two'), tool('Bash')];
    const reply = say('b');
    const before = run([...first, reply]);
    const after = run([...first, { ...reply, text: 'bc' }]);
    expect(after.length).toBe(before.length);
    after.slice(0, -1).forEach((r, i) => expect(r).toBe(before[i]));
  });

  it('replaces the former last fold when a prompt follows it and keeps the others', () => {
    const run = setup();
    const events = [user('one'), tool('Bash'), say('a'), user('two'), tool('Bash'), say('b')];
    const before = run(events);
    const after = run([...events, user('three')]);
    const folds = (rows: FoldRow[]) => rows.filter((r) => r.kind === 'fold');
    expect(folds(after)[0]).toBe(folds(before)[0]);
    expect(folds(after)[1]).not.toBe(folds(before)[1]);
    expect(folds(after)[1]).toMatchObject({ last: false });
  });

  it('gives the rows foldTurns gives at every step, with costs and a doc card that moves to a later turn', () => {
    const run = setup();
    const write = (n: number) => tool('Write', { file_path: '/r/docs/plan.md', content: `v${n}` });
    const w1 = write(1);
    const w2 = write(2);
    const events = [
      say('hi'),
      user('one'),
      w1,
      result(w1.id),
      say('a'),
      done(0.1),
      user('two'),
      tool('Bash'),
      say('b'),
      done(0.3),
      user('three'),
      w2,
      result(w2.id),
      say('c'),
      done(0.6),
    ];
    for (let i = 1; i <= events.length; i++) {
      const now = events.slice(0, i);
      expect(run(now)).toEqual(fold(now));
    }
  });

  it('refolds an earlier turn whose doc card a later write takes over', () => {
    const write = (n: number) => tool('Write', { file_path: '/r/docs/plan.md', content: `v${n}` });
    const w1 = write(1);
    const before = [user('one'), w1, result(w1.id), say('a'), user('two')];
    const items = buildTranscript(before);
    const after = [...before, write(2)];
    const more = [...items, buildTranscript(after).at(-1)!];
    const folds = createFoldBuilder();
    folds(items, before);
    expect(folds(more, after)).toEqual(foldTurns(more, after));
  });
});

describe('foldTurns', () => {
  it('moves steps and earlier text into one fold above the last reply', () => {
    const rows = fold([user('go'), say('looking'), tool('Bash'), say('done')]);
    expect(kinds(rows)).toEqual(['user', 'fold', 'assistant']);
    expect(rows[1]).toMatchObject({ kind: 'fold', last: true });
    expect((rows[1] as Extract<FoldRow, { kind: 'fold' }>).hidden.map((h) => h.kind)).toEqual(['assistant', 'step']);
  });

  it('keeps blocked cards, error system rows and doc and sketch cards visible', () => {
    const spec = tool('Write', { file_path: '/w/.claude/specs/a.md', content: 'x' });
    const sketch = tool('Write', { file_path: '/w/.claude/sketches/a.html', content: 'x' });
    const events: ChatEvent[] = [
      user('go'),
      tool('Bash'),
      { id: 'b1', kind: 'blocked', at: 1 } as unknown as ChatEvent,
      { id: 's1', kind: 'system', text: 'Hook blocked Bash', error: true, at: 2 },
      { id: 's2', kind: 'system', text: 'Compact', at: 3 },
      spec,
      sketch,
      say('done'),
    ];
    expect(kinds(fold(events))).toEqual(['user', 'blocked', 'system', 'file', 'file', 'fold', 'assistant']);
  });

  it('prices each turn from its own results', () => {
    const events = [
      user('go'),
      tool('Bash'),
      say('ok'),
      done(0.5),
      user('again'),
      tool('Bash'),
      say('hi'),
      done(0.25),
      done(0.05),
    ];
    const costs = fold(events).flatMap((r) => (r.kind === 'fold' ? [r.work.cost] : []));
    expect(costs[0]).toBeCloseTo(0.5);
    expect(costs[1]).toBeCloseTo(0.3);
  });
});

describe('claims read', () => {
  const claims = (events: ChatEvent[]) =>
    (fold(events).find((r) => r.kind === 'fold') as Extract<FoldRow, { kind: 'fold' }>).claims;
  const search = tool('mcp__agentview__wiki_search', { query: 'q' });
  const page = tool('mcp__agentview__wiki_page', { id: 'p1' });
  const text = [
    '- page [p1] Notes (Work, live)',
    '- [c1] (2026-11-01, live) Uses bun (on Notes / Tools)',
    '- [c2] (undated, proposed) Prefers (short) replies',
  ].join('\n');

  it('lists claim lines once per id, with their page, and skips page lines', () => {
    const events = [
      user('go'),
      search,
      result(search.id, false, text),
      page,
      result(page.id, false, '# Notes\n## Tools\n- [c1] (2026-11-01, live) Uses bun (on Notes / Tools)'),
      say('ok'),
    ];
    expect(claims(events)).toEqual([
      { id: 'c1', text: 'Uses bun', where: 'Notes / Tools' },
      { id: 'c2', text: 'Prefers (short) replies', where: '' },
    ]);
  });
});

describe('remembered', () => {
  it('holds the memory file a Write in the server history wrote', () => {
    const events: ChatEvent[] = JSON.parse(
      readFileSync(new URL('../../../../../shared/fixtures/remembered-history.json', import.meta.url), 'utf8'),
    );
    const items = buildTranscript(events);
    const rows = foldTurns(items, events, docCards(items));
    expect(rows.flatMap((r) => (r.kind === 'fold' ? [r.remembered] : []))).toEqual([
      ['/Users/x/.claude-alt/projects/-Users-x-repo/memory/prefs.md'],
    ]);
  });
});
