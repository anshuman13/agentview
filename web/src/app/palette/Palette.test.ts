import { afterEach, describe, expect, it } from 'bun:test';
import { unstubAllGlobals } from '../../../../testing';
import { searchAll, transcriptHits } from '../../hub/ask/data/search';
import {
  buildCommands,
  entryKey,
  selIndex,
  matchCommand,
  paletteItems,
  pinCommands,
  rankCommands,
  rankItems,
  remember,
  saidItems,
  seeAllCount,
  type PaletteItem,
} from './paletteLogic';
afterEach(unstubAllGlobals);

const models = [
  { value: 'claude-opus-4-1', displayName: 'Opus 4.1' },
  { value: 'claude-sonnet-4-5', displayName: 'Sonnet 4.5' },
];
const cmds = buildCommands(models, true);
const ids = (rows: ReturnType<typeof rankCommands>) => rows.map((r) => r.cmd.id);

describe('matchCommand', () => {
  it('prefers a word-start substring over one inside a word', () => {
    const start = matchCommand('View: Show Explorer', 'show')!;
    const inside = matchCommand('View: Showcase', 'how')!;
    expect(start.hits).toEqual([6, 7, 8, 9]);
    expect(start.score).toBeGreaterThan(inside.score);
  });

  it('ranks the query as one phrase above scattered word matches', () => {
    const phrase = matchCommand('Editor: Go to Type Definition', 'go to type definition')?.score ?? 0;
    const scattered = matchCommand('TypeScript: Go to Source Definition', 'go to type definition')?.score ?? 0;
    expect(phrase).toBeGreaterThan(scattered);
    expect(scattered).toBeGreaterThan(0);
  });

  it('falls back to a subsequence match and scores it below a substring', () => {
    const sub = matchCommand('Chat: Compact Context', 'cct')!;
    expect(sub.hits).toEqual([0, 6, 12]);
    expect(sub.score).toBeLessThan(matchCommand('Chat: Compact Context', 'compact')!.score);
    expect(matchCommand('Chat: Stop the Agent', 'xyz')).toBeNull();
  });
});

describe('rankCommands', () => {
  it('keeps definition order and caps at 12 rows without a query', () => {
    const rows = rankCommands(cmds, '', []);
    expect(rows).toHaveLength(12);
    expect(ids(rows).slice(0, 2)).toEqual(['view:explorer', 'view:changes']);
    expect(rows.every((r) => !r.recent)).toBe(true);
  });

  it('puts recently used commands first, most recent on top', () => {
    const rows = rankCommands(cmds, '', ['stop', 'terminal']);
    expect(ids(rows).slice(0, 3)).toEqual(['stop', 'terminal', 'view:explorer']);
    expect(rows.map((r) => r.recent).slice(0, 3)).toEqual([true, true, false]);
  });
});

describe('pinned chats', () => {
  const pinned = pinCommands(
    ['s2', 'gone', 's1'],
    [{ sessionId: 's1', title: 'Stop the Agent' }],
    [{ sessionId: 's2', title: 'Fix login' }],
  );

  it('lists chats that exist, capped at 20', () => {
    expect(pinned.map((c) => c.id)).toEqual(['pin:s2', 'pin:s1']);
    const many = Array.from({ length: 25 }, (_, i) => ({ sessionId: `s${i}`, title: `c${i}` }));
    expect(
      pinCommands(
        many.map((c) => c.sessionId),
        [],
        many,
      ),
    ).toHaveLength(20);
  });
});

describe('remember', () => {
  it('moves the id to the front, dedupes and caps the list', () => {
    expect(remember(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    expect(remember(['a', 'b'], 'c', 2)).toEqual(['c', 'a']);
  });
});

describe('palette items', () => {
  const base = { version: 1, updated_at: 0, deleted: 0, field_times: '{}', dirty: 0 };
  const data = {
    items: [
      { ...base, id: 't1', profile: 'work', title: 'Ship report', text: 'body', status: 'open' },
      { ...base, id: 't2', profile: 'work', title: 'Ship dismissed', status: 'dismissed' },
      { ...base, id: 't3', profile: 'work', title: 'Ship deleted', status: 'open', deleted: 1 },
      { ...base, id: 't4', profile: 'personal', title: null, text: 'Ship done text', status: 'done' },
    ],
    meetings: [
      { ...base, id: 'm1', profile: 'work', title: 'Ship sync', starts_at: 1, state: null },
      { ...base, id: 'block:1', profile: 'work', title: 'Ship block', starts_at: 1, state: null },
      { ...base, id: 'm2', profile: 'work', title: 'Ship gone', starts_at: 1, state: null, deleted: 1 },
    ],
    pages: [{ ...base, id: 'p1', profile: 'work', title: null, state: null }],
  } as unknown as Parameters<typeof paletteItems>[0];
  const items = paletteItems(data);

  it('keeps the Search page order with a query even for recent items, and caps at 8', () => {
    expect(rankItems(items, 'ship', ['meeting:work:m1'])).toEqual(rankItems(items, 'ship', []));
    const many: PaletteItem[] = Array.from({ length: 12 }, (_, i) => ({
      kind: 'task',
      profile: 'work',
      id: `x${i}`,
      title: `Task ${i}`,
      at: null,
      row: { title: `Task ${i}`, status: 'open' },
    }));
    expect(rankItems(many, 'task', [])).toHaveLength(8);
  });
});

describe('seeAllCount', () => {
  const base = { deleted: 0, created_at: 0, updated_at: 0 };
  const data = {
    items: [
      { ...base, id: 't1', profile: 'work', title: 'Plan', text: 'zebra in the notes', status: 'open' },
      { ...base, id: 't2', profile: 'personal', title: 'Buy food', text: 'zebra', status: 'open' },
    ],
    meetings: [
      { ...base, id: 'm1', profile: 'work', title: 'Sync', summary: 'zebra count', starts_at: 1, state: null },
      { ...base, id: 'block:t1', profile: 'work', title: 'zebra block', starts_at: 1, state: null },
    ],
    facts: [],
    pages: [],
    jobs: [{ ...base, id: 'j1', profile: 'work', name: 'Digest', prompt: 'list each zebra' }],
  } as unknown as Parameters<typeof seeAllCount>[0];

  it('lists only wiki and job rows naming every @person, and See all agrees', () => {
    const jobs = [...data.jobs, { ...base, id: 'j2', profile: 'work', name: 'Kari zebra', prompt: '' }];
    const withKari = { ...data, jobs } as typeof data;
    const items = paletteItems(withKari, 'all');
    const kinds = (q: string) =>
      rankItems(items, q, [])
        .filter((h) => h.item.kind === 'job')
        .map((h) => h.item.id);
    expect(kinds('@kari zebra')).toEqual(['j2']);
    expect(kinds('@kari')).toEqual(['j2']);
    expect(seeAllCount(withKari, 'all', '@kari')).toBe(rankItems(items, '@kari', []).length);
  });

  it('equals the Search page task total and the palette task list', () => {
    const tasks = { ...data, meetings: [], jobs: [] };
    const shown = searchAll(tasks, 'zebra').tasks.total;
    expect(seeAllCount(tasks, 'all', 'zebra')).toBe(shown);
    expect(rankItems(paletteItems(tasks), 'zebra', []).length).toBe(shown);
  });
});

describe('palette transcripts', () => {
  const base = { deleted: 0, created_at: 0, updated_at: 0, state: null };
  const data = {
    items: [],
    meetings: [
      { ...base, id: 'm1', profile: 'work', title: 'Zebra sync', starts_at: 1 },
      { ...base, id: 'm2', profile: 'work', title: 'Planning', starts_at: 2 },
      { ...base, id: 'm3', profile: 'personal', title: 'Dentist', starts_at: 3 },
      { ...base, id: 'm4', profile: 'work', title: 'Gone', starts_at: 4, deleted: 1 },
    ],
    facts: [],
    pages: [],
    jobs: [],
  } as unknown as Parameters<typeof seeAllCount>[0];
  const said = new Map([
    ['work:m2', 'we saw a zebra'],
    ['work:m1', 'zebra again'],
    ['personal:m3', 'zebra teeth'],
    ['work:m4', 'zebra gone'],
  ]);
  const items = paletteItems(data);

  it('keeps only transcript hits whose meeting has every @person, so See all still agrees', () => {
    const met = { ...data, meetings: data.meetings.map((m) => (m.id === 'm1' ? { ...m, people: '["Sam Berg"]' } : m)) };
    const hits = transcriptHits(said, met.meetings, 'all', 'zebra', ['sam']);
    expect(hits.map((h) => h.id)).toEqual(['m1']);
    expect(seeAllCount(met, 'all', '@sam zebra', hits.length)).toBe(searchAll(met, '@sam zebra').total + hits.length);
  });

  it('keeps the selected entry when transcript rows arrive after a move down', () => {
    const cmd = { row: { cmd: { id: 'theme', label: 'Preferences: Toggle Theme' }, hits: [], recent: false } };
    const before = [cmd, ...rankItems(items, 'zebra', [], 8, Date.now()).map((h) => ({ item: h })), { all: 1 }];
    const sel = entryKey(before[selIndex(before, null) + 2]);
    expect(sel).toBe('see-all');
    const hits = transcriptHits(said, data.meetings, 'all', 'zebra');
    const after = [
      cmd,
      ...rankItems(items, 'zebra', [], 8, Date.now(), saidItems(items, hits, 'zebra')).map((h) => ({ item: h })),
      { all: 4 },
    ];
    expect(after[2]).not.toEqual(before[2]);
    expect(selIndex(after, sel)).toBe(after.length - 1);
    expect(selIndex(after, entryKey(before[1]))).toBe(1);
    expect(selIndex(after, 'meeting:work:gone')).toBe(0);
    expect(new Set(after.map(entryKey)).size).toBe(after.length);
  });
});
