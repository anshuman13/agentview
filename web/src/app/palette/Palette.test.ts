import { afterEach, describe, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../testing';
import { searchAll, transcriptHits } from '../../hub/ask/data/search';
import { rememberOpen } from '../../../../shared/text/searchRecent';
import { carryOver, clearQueries, loadRecent, rememberPicked } from '../../hub/ask/data/recent';
import {
  buildCommands,
  entryKey,
  itemKey,
  openedKey,
  selIndex,
  nextTab,
  tabEntries,
  blankEntries,
  tabKeyDir,
  tabKinds,
  matchCommand,
  paletteItems,
  pinCommands,
  rankCommands,
  rankItems,
  recentItems,
  remember,
  saidItems,
  seeAllCount,
  type PaletteItem,
} from './paletteLogic';

const storage = () => {
  const data = new Map<string, string>();
  stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
};
afterEach(unstubAllGlobals);

const models = [
  { value: 'claude-opus-4-1', displayName: 'Opus 4.1' },
  { value: 'claude-sonnet-4-5', displayName: 'Sonnet 4.5' },
];
const cmds = buildCommands(models, true);
const ids = (rows: ReturnType<typeof rankCommands>) => rows.map((r) => r.cmd.id);

describe('matchCommand', () => {
  it('matches everything on an empty query', () => {
    expect(matchCommand('View: Show Explorer', '  ')).toEqual({ score: 0, hits: [] });
  });

  it('prefers a word-start substring over one inside a word', () => {
    const start = matchCommand('View: Show Explorer', 'show')!;
    const inside = matchCommand('View: Showcase', 'how')!;
    expect(start.hits).toEqual([6, 7, 8, 9]);
    expect(start.score).toBeGreaterThan(inside.score);
  });

  it('matches each query word independently', () => {
    const m = matchCommand('View: Show Source Control', 'view control')!;
    expect(m.hits).toEqual([0, 1, 2, 3, 18, 19, 20, 21, 22, 23, 24]);
    expect(matchCommand('View: Show Source Control', 'view github')).toBeNull();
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

  it('filters by the query and sorts the best match first', () => {
    const rows = rankCommands(cmds, 'explorer', []);
    expect(ids(rows)[0]).toBe('view:explorer');
    expect(ids(rankCommands(cmds, 'model', []))).toEqual([
      'model:claude-opus-4-1',
      'model:claude-sonnet-4-5',
      'mode:plan',
      'mode:default',
    ]);
  });

  it('keeps recent matches ahead of other matches', () => {
    const rows = rankCommands(cmds, 'view', ['page:deploy']);
    expect(ids(rows)[0]).toBe('page:deploy');
    expect(ids(rows)).not.toContain('stop');
  });
  it('lists Deploy only when it is set up', () => {
    expect(buildCommands(models, false).map((c) => c.id)).not.toContain('page:deploy');
    expect(buildCommands(models, true).map((c) => c.id)).toContain('page:deploy');
  });
  it('leaves out hidden page and palette commands', () => {
    const labels = (hidden: string[]) =>
      buildCommands(models, true, undefined, [], undefined, hidden).map((c) => c.label);
    expect(labels([])).toContain('View: Sketches');
    expect(labels(['page:sketches'])).not.toContain('View: Sketches');
    expect(labels(['page:sketches'])).toContain('View: Deploy');
    expect(labels(['palette:theme'])).not.toContain('Preferences: Toggle Theme');
    expect(labels(['page:finance'])).not.toContain('Finance: Show portfolio');
    expect(labels(['page:finance'])).not.toContain('Finance: My finances');
  });
  it('opens My finances from the palette', () => {
    expect(ids(rankCommands(cmds, 'my finances', []))[0]).toBe('finance:personal');
  });
  it('names the portfolio toggle by its state', () => {
    const label = (shown: boolean) =>
      buildCommands(models, false, undefined, [], undefined, [], shown).find((c) => c.id === 'finance:portfolio')
        ?.label;
    expect(label(false)).toBe('Finance: Show portfolio');
    expect(label(true)).toBe('Finance: Hide portfolio');
  });
  it('offers the Codex views', () => {
    expect(ids(rankCommands(cmds, 'tasks', []))).toContain('codex:tasks');
  });
});

describe('pinned chats', () => {
  const pinned = pinCommands(
    ['s2', 'gone', 's1'],
    [{ sessionId: 's1', title: 'Stop the Agent' }],
    [{ sessionId: 's2', title: 'Fix login' }],
  );
  const all = [...cmds, ...pinned];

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

  it('sorts before recent commands with an empty query', () => {
    expect(ids(rankCommands(all, '', ['stop'], 14)).slice(0, 3)).toEqual(['pin:s2', 'pin:s1', 'stop']);
  });

  it('ranks above an equal match with a query', () => {
    expect(ids(rankCommands(all, 'chat: stop the agent', [])).slice(0, 2)).toEqual(['pin:s1', 'stop']);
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

  it('lists live tasks, meetings without blocks and pages', () => {
    expect(items.map(itemKey)).toEqual(['task:work:t1', 'task:personal:t4', 'meeting:work:m1', 'wiki:work:p1']);
    expect(items.map((i) => i.title)).toEqual(['Ship report', 'Ship done text', 'Ship sync', 'Untitled']);
  });

  it('gives task items the search hit state and meetings their day and time', () => {
    expect(items[0].state).toBeUndefined();
    expect(items[1].state).toStartWith('Done ');
    expect(items[2].state).toMatch(/\d\d:\d\d$/);
    expect(items[3].state).toBeUndefined();
  });

  it('lists meetings in the shared search order, also one matching only by a person', () => {
    const now = new Date(2026, 11, 3, 10, 5).getTime();
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    const meetings = [
      {
        ...base,
        id: 'b',
        profile: 'work',
        title: 'Budget review',
        people: '["Mira Holm"]',
        starts_at: at(1, 14),
        state: null,
      },
      { ...base, id: 'o', profile: 'work', title: 'Hiring sync', people: '["Sam"]', starts_at: at(2, 10), state: null },
      { ...base, id: 'm', profile: 'work', title: '1:1 with Mira', starts_at: at(4, 13), state: null },
    ];
    const found = rankItems(
      paletteItems({ items: [], meetings, pages: [] } as unknown as Parameters<typeof paletteItems>[0], 'all', now),
      'mira',
      [],
      8,
      now,
    );
    expect(found.map((r) => r.item.id)).toEqual(['m', 'b']);
    expect(found[0].item.state).toBe('Tomorrow 13:00');
    expect(found[0].hits).toEqual([9, 10, 11, 12]);
    const items = paletteItems(
      { items: [], meetings, pages: [] } as unknown as Parameters<typeof paletteItems>[0],
      'all',
      now,
    );
    expect(rankItems(items, '@mira', [], 8, now).map((r) => r.item.id)).toEqual(['b']);
    expect(rankItems(items, '@sam hiring', [], 8, now).map((r) => r.item.id)).toEqual(['o']);
  });

  it('lists a task matching only by its notes, marking the notes snippet', () => {
    expect(rankItems(items, 'body', [])).toEqual([
      { item: items[0], hits: [], snip: { text: 'body', hits: [0, 1, 2, 3] } },
    ]);
    expect(rankItems(items, 'report', [])[0].hits).toEqual([5, 6, 7, 8, 9, 10]);
  });

  it('lists only done tasks for is:done', () => {
    expect(rankItems(items, 'is:done', []).map((r) => itemKey(r.item))).toEqual(['task:personal:t4']);
    expect(rankItems(items, 'ship is:done', []).map((r) => itemKey(r.item))).toEqual([
      'task:personal:t4',
      'meeting:work:m1',
    ]);
  });

  it('lists every item for a blank query, recent first', () => {
    expect(rankItems(items, '', ['meeting:work:m1']).map((r) => itemKey(r.item))[0]).toBe('meeting:work:m1');
    expect(rankItems(items, ' ', [], 50)).toHaveLength(items.length);
  });

  it('keeps the shared search order for tasks, then meetings', () => {
    expect(rankItems(items, 'ship', []).map((r) => itemKey(r.item))).toEqual([
      'task:work:t1',
      'task:personal:t4',
      'meeting:work:m1',
    ]);
  });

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

  it('lists an item opened on the Search page in a blank palette', () => {
    storage();
    localStorage.setItem(
      'codex:search:recent',
      JSON.stringify({ queries: ['ship'], opened: rememberOpen([], 'meeting:work:m1') }),
    );
    expect(recentItems(items, loadRecent().opened).map((r) => itemKey(r.item))).toEqual(['meeting:work:m1']);
    rememberPicked('', 'task:work:t1');
    expect(loadRecent()).toEqual({ queries: ['ship'], opened: ['task:work:t1', 'meeting:work:m1'] });
  });

  it('remembers the query with an item opened from the palette', () => {
    storage();
    rememberPicked('  vet ', 'task:work:t1');
    const r = JSON.parse(localStorage.getItem('codex:search:recent')!);
    expect(r.queries[0]).toBe('vet');
    expect(r.opened[0]).toBe('task:work:t1');
    rememberPicked('  ', 'meeting:work:m1');
    rememberPicked('ship', null);
    expect(loadRecent()).toEqual({ queries: ['ship', 'vet'], opened: ['meeting:work:m1', 'task:work:t1'] });
  });

  it('Clear empties the stored queries and keeps the opened items', () => {
    storage();
    rememberPicked('ship', 'task:work:t1');
    clearQueries();
    expect(loadRecent()).toEqual({ queries: [], opened: ['task:work:t1'] });
  });

  it('carries the old palette list over once, without claims', () => {
    storage();
    localStorage.setItem('codex:search:recent', JSON.stringify({ queries: [], opened: ['task:work:t1'] }));
    localStorage.setItem('agentview.palette.items', JSON.stringify(['claim:work:f1', 'wiki:work:p1', 'task:work:t1']));
    expect(loadRecent().opened).toEqual(['task:work:t1', 'wiki:work:p1']);
    expect(localStorage.getItem('agentview.palette.items')).toBeNull();
    expect(carryOver(['a:1'], ['task:1', 'meeting:2', 'job:3', 'wiki:4', 'task:5'])).toHaveLength(5);
  });

  it('remembers a claim as its page and drops a claim with no page', () => {
    const claim = (page_id: string | null): PaletteItem => ({
      kind: 'claim',
      profile: 'work',
      id: 'f1',
      title: 'x',
      at: null,
      fact: { page_id } as PaletteItem['fact'],
    });
    expect(openedKey(claim('p1'))).toBe('wiki:work:p1');
    expect(openedKey(claim(null))).toBeNull();
    expect(openedKey(items[0])).toBe('task:work:t1');
  });

  it('lists recent items in order, skipping gone ones, capped at 5', () => {
    expect(recentItems(items, ['gone', 'wiki:work:p1', 'task:work:t1']).map((r) => r.item.id)).toEqual(['p1', 't1']);
    const keys = items.map(itemKey);
    expect(recentItems(items, [...keys, ...keys], 3)).toHaveLength(3);
  });

  it('dedupes stored item keys', () => {
    expect(remember(['a', 'b', 'c'], 'c', 5)).toEqual(['c', 'a', 'b']);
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

  it('counts tasks, meetings and jobs matching the query', () => {
    expect(seeAllCount(data, 'all', 'zebra')).toBe(4);
  });

  it('is 0 without a match or with a blank query', () => {
    expect(seeAllCount(data, 'all', 'giraffe')).toBe(0);
    expect(seeAllCount(data, 'all', '  ')).toBe(0);
  });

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

  it('respects the profile filter', () => {
    expect(seeAllCount(data, 'personal', 'zebra')).toBe(1);
    expect(seeAllCount(data, 'work', 'zebra')).toBe(3);
  });

  it('equals the Search page task total and the palette task list', () => {
    const tasks = { ...data, meetings: [], jobs: [] };
    const shown = searchAll(tasks, 'zebra').tasks.total;
    expect(seeAllCount(tasks, 'all', 'zebra')).toBe(shown);
    expect(rankItems(paletteItems(tasks), 'zebra', []).length).toBe(shown);
  });

  it('lists only the shown profile, as many tasks as See all counts', () => {
    const tasks = { ...data, meetings: [], jobs: [] };
    const listed = rankItems(paletteItems(tasks, 'work'), 'zebra', []);
    expect(listed.some((h) => h.item.profile === 'personal')).toBe(false);
    expect(listed.length).toBe(
      searchAll({ ...tasks, items: tasks.items.filter((r) => r.profile === 'work') }, 'zebra').tasks.total,
    );
    expect(listed.length).toBe(seeAllCount(tasks, 'work', 'zebra'));
  });

  it('counts wiki facts', () => {
    const withFact = {
      ...data,
      pages: [{ ...base, id: 'p1', profile: 'work', title: 'Animals', summary: '', state: null }],
      facts: [{ ...base, id: 'f1', profile: 'work', page_id: 'p1', text: 'The zebra is striped', state: null }],
    } as unknown as Parameters<typeof seeAllCount>[0];
    expect(seeAllCount(withFact, 'all', 'zebra')).toBeGreaterThan(4);
  });
});

describe('palette wiki and jobs', () => {
  const base = { deleted: 0, created_at: 0 };
  const data = {
    items: [],
    meetings: [],
    pages: [
      { ...base, id: 'p1', profile: 'work', title: 'Animals', summary: 'zebra notes', state: null, updated_at: 5 },
      { ...base, id: 'p2', profile: 'work', title: 'Zebra care', summary: '', state: null, updated_at: 1 },
    ],
    facts: [
      {
        ...base,
        id: 'f1',
        profile: 'work',
        page_id: 'p1',
        text: 'Feed at noon',
        sources: '[{"kind":"doc","label":"zebra guide"}]',
        state: null,
        updated_at: 9,
      },
      { ...base, id: 'f2', profile: 'work', page_id: 'p1', text: 'The zebra is striped', state: null, updated_at: 2 },
      {
        ...base,
        id: 'f3',
        profile: 'work',
        page_id: 'p1',
        text: 'Old zebra claim',
        state: null,
        superseded_by: 'f2',
        updated_at: 3,
      },
    ],
    jobs: [
      { ...base, id: 'j1', profile: 'work', name: 'Digest', prompt: 'list each zebra', updated_at: 1 },
      { ...base, id: 'j2', profile: 'work', name: 'Zebra watch', prompt: '', updated_at: 0 },
    ],
  } as unknown as Parameters<typeof seeAllCount>[0];
  const items = paletteItems(data);

  it('lists pages, current claims and jobs', () => {
    expect(items.map(itemKey)).toEqual([
      'wiki:work:p1',
      'wiki:work:p2',
      'claim:work:f1',
      'claim:work:f2',
      'job:work:j1',
      'job:work:j2',
    ]);
  });

  it('ranks title hits first and marks them like tasks', () => {
    const found = rankItems(items, 'zebra', [], 50);
    expect(found.map((r) => itemKey(r.item))).toEqual([
      'wiki:work:p2',
      'wiki:work:p1',
      'claim:work:f2',
      'claim:work:f1',
      'job:work:j2',
      'job:work:j1',
    ]);
    expect(found[0].hits).toEqual([0, 1, 2, 3, 4]);
    expect(found[1].hits).toEqual([]);
    expect(found[2].hits).toEqual([4, 5, 6, 7, 8]);
  });

  it('agrees with the see all count', () => {
    expect(rankItems(items, 'zebra', [], 50).length).toBe(seeAllCount(data, 'all', 'zebra'));
  });

  it('opens claims under Wiki and jobs under Jobs', () => {
    const wiki = items.filter((i) => tabKinds('Library')!.includes(i.kind)).map((i) => i.id);
    expect(wiki).toEqual(['p1', 'p2', 'f1', 'f2']);
    expect(items.filter((i) => tabKinds('Routines')!.includes(i.kind)).map((i) => i.id)).toEqual(['j1', 'j2']);
  });
});

describe('palette tabs', () => {
  const pin = { row: { cmd: { id: 'pin:a', label: 'Chat: A', pinned: true }, hits: [], recent: false } };
  const cmd = { row: { cmd: { id: 'theme', label: 'Preferences: Toggle Theme' }, hits: [], recent: false } };
  const item = (kind: PaletteItem['kind']) => ({
    item: { item: { kind, profile: 'work', id: kind, title: kind, at: null }, hits: [] },
  });
  const all = { all: 3 };
  const entries = [pin, cmd, item('task'), item('meeting'), item('wiki'), item('claim'), item('job'), all];

  it('filters entries by tab', () => {
    expect(tabEntries(entries, 'All')).toEqual(entries);
    expect(tabEntries(entries, 'Chats')).toEqual([pin]);
    expect(tabEntries(entries, 'Commands')).toEqual([cmd]);
    expect(tabEntries(entries, 'Tasks')).toEqual([item('task')]);
    expect(tabEntries(entries, 'Meetings')).toEqual([item('meeting')]);
    expect(tabEntries(entries, 'Library')).toEqual([item('wiki'), item('claim')]);
    expect(tabEntries(entries, 'Routines')).toEqual([item('job')]);
  });

  it('lists up to 5 stored queries first in a blank field, only under All', () => {
    const queries = ['a', 'b is:open', 'c', 'd', 'e', 'f'];
    const entries = blankEntries(queries, [item('task').item], [cmd.row]);
    expect(entries).toEqual([...queries.slice(0, 5).map((query) => ({ query })), item('task'), cmd]);
    expect(entryKey(entries[1])).toBe('query:b is:open');
    expect(tabEntries(entries, 'Tasks')).toEqual([item('task')]);
    expect(tabEntries(entries, 'Commands')).toEqual([cmd]);
  });

  it('steps tabs and wraps', () => {
    expect(nextTab('All', 1)).toBe('Chats');
    expect(nextTab('All', -1)).toBe('Commands');
    expect(nextTab('Commands', 1)).toBe('All');
  });

  it('changes tab with arrows only on an empty field or at an edge', () => {
    expect(tabKeyDir('ArrowRight', '', 0, 0)).toBe(1);
    expect(tabKeyDir('ArrowLeft', 'abc', 0, 0)).toBe(-1);
    expect(tabKeyDir('ArrowRight', 'abc', 3, 3)).toBe(1);
    expect(tabKeyDir('ArrowLeft', 'abc', 2, 2)).toBe(0);
    expect(tabKeyDir('ArrowRight', 'abc', 0, 3)).toBe(0);
    expect(tabKeyDir('ArrowDown', '', 0, 0)).toBe(0);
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

  it('lists transcript hits after meeting title hits, skipping meetings already listed', () => {
    const hits = transcriptHits(said, data.meetings, 'all', 'zebra');
    const rows = rankItems(items, 'zebra', [], 8, Date.now(), saidItems(items, hits, 'zebra'));
    expect(rows.map((r) => [r.item.id, !!r.item.said])).toEqual([
      ['m1', false],
      ['m2', true],
      ['m3', true],
    ]);
    expect(rows[1].item.said).toEqual({ text: 'we saw a zebra', hits: [9, 10, 11, 12, 13], query: 'zebra' });
  });

  it('counts the transcript hits in See all like the Search page', () => {
    for (const filter of ['all', 'work', 'personal'] as const) {
      const hits = transcriptHits(said, data.meetings, filter, 'zebra');
      const keep = data.meetings.filter((m) => filter === 'all' || m.profile === filter);
      const page = searchAll({ ...data, meetings: keep }, 'zebra').total + hits.length;
      expect(seeAllCount(data, filter, 'zebra', hits.length)).toBe(page);
    }
    expect(transcriptHits(said, data.meetings, 'work', 'zebra').map((h) => h.id)).toEqual(['m2', 'm1']);
  });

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

describe('palette snippets', () => {
  const base = { deleted: 0, created_at: 0, updated_at: 0, state: null };
  const data = {
    items: [
      { ...base, id: 't1', profile: 'work', status: 'open', title: 'Call the bank', text: 'ask about the walrus fund' },
      { ...base, id: 't2', profile: 'work', status: 'open', title: 'Walrus plan', text: 'walrus notes' },
    ],
    meetings: [
      { ...base, id: 'm1', profile: 'work', title: 'Planning', starts_at: 1, summary: 'We agreed the walrus budget.' },
    ],
    facts: [],
    pages: [],
    jobs: [],
  } as unknown as Parameters<typeof seeAllCount>[0];

  it('shows a marked snippet only when the title has no hit', () => {
    const rows = rankItems(paletteItems(data), 'walrus', []);
    const by = new Map(rows.map((r) => [r.item.id, r]));
    expect(by.get('t2')?.snip).toBeUndefined();
    expect(by.get('t1')?.snip).toEqual({ text: 'ask about the walrus fund', hits: [14, 15, 16, 17, 18, 19] });
    expect(by.get('m1')?.snip).toEqual({ text: 'We agreed the walrus budget.', hits: [14, 15, 16, 17, 18, 19] });
  });
});
