import { afterEach, describe, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../testing';
import { RECENT, loadRecent, rememberPicked, watchRecent } from './data/ask/recent';
import type { SearchRecent } from '../../../shared/text/searchRecent';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { Hits, nextHit, SearchResults, SearchStart, SCOPE_PAGE, type ScopeGroup } from './Search';
import { openedHits, searchAll } from './data/ask/search';
import { meetingWhen } from './tasks/week/time';
import type { ItemRow } from './data/sync';

const row = (id: string, status: string, at: number | null, updated_at = 1) =>
  ({ id, profile: 'work', title: `Ship ${id}`, text: '', status, at, updated_at, deleted: 0 }) as unknown as ItemRow;
const data = (items: ItemRow[]) => ({ items, meetings: [], facts: [], pages: [], jobs: [] });

describe('Search hits', () => {
  it('give task hits their state and mark done ones', () => {
    const hits = searchAll(
      data([
        row('a', 'open', -86_400_000),
        row('b', 'open', 2000),
        row('c', 'done', null, 900),
        row('d', 'note', null),
      ]),
      'ship',
      {},
      1000,
      String,
    ).tasks.hits;
    expect(hits.map((h) => [h.id, h.state, h.done])).toEqual([
      ['a', 'Overdue', false],
      ['b', 'Due 2000', false],
      ['d', 'Note', false],
      ['c', expect.stringMatching(/^Done /), true],
    ]);
  });

  it('date meeting hits and rank them by title, then today, upcoming and past', () => {
    const now = new Date(2026, 11, 3, 10, 5).getTime();
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 15).getTime();
    const meeting = (id: string, title: string, starts_at: number, notes: string | null = null) => ({
      id,
      profile: 'work',
      title,
      notes,
      starts_at,
      deleted: 0,
    });
    const meetings = [
      meeting('past', 'Stand-up', at(1, 9)),
      meeting('notes', 'Planning', at(3, 11), 'move the stand-up'),
      meeting('next', 'Stand-up', at(4, 9)),
      meeting('today', 'Stand-up', at(3, 9)),
    ] as never[];
    const hits = searchAll({ ...data([]), meetings }, 'stand-up', {}, now, String, (t) => meetingWhen(t, now)).meetings
      .hits;
    expect(hits.map((h) => h.id)).toEqual(['today', 'next', 'past', 'notes']);
    expect(hits.map((h) => h.when)).toEqual(['09:15', 'Tomorrow 09:15', expect.stringMatching(/1.*09:15$/), '11:15']);
    const html = renderToStaticMarkup(
      <Hits label="Meetings" group={{ hits: hits.slice(0, 2), total: 2 }} open={() => {}} onAll={() => {}} />,
    );
    expect(html).toContain('Work · 09:15');
    expect(html).toContain('Work · Tomorrow 09:15');
  });

  it('rank wiki and job hits by title, then newest, and mark them', () => {
    const base = { profile: 'work', deleted: 0, state: 'live' };
    const pages = [
      { ...base, id: 'body', title: 'Platform', summary: 'the gateway', updated_at: 9 },
      { ...base, id: 'title', title: 'Gateway', summary: '', updated_at: 1 },
    ] as never[];
    const jobs = [
      { ...base, id: 'prompt', name: 'Morning', prompt: 'check the gateway', updated_at: 9 },
      { ...base, id: 'old', name: 'Gateway sync', prompt: '', updated_at: 1 },
      { ...base, id: 'new', name: 'Gateway check', prompt: '', updated_at: 5 },
    ] as never[];
    const r = searchAll({ ...data([]), pages, jobs }, 'gateway');
    expect(r.wiki.hits.map((h) => h.id)).toEqual(['title', 'body']);
    expect(r.jobs.hits.map((h) => h.id)).toEqual(['new', 'old', 'prompt']);
    expect(r.jobs.hits[0].titleHits).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(r.wiki.hits[1].snippetHits?.length).toBe(7);
  });

  it('title a claim hit with the whole claim text and mark the plain words', () => {
    const text = `${'The platform team owns the rollout plan and reviews it every week. '.repeat(3)}The gateway limits each user.`;
    const facts = [{ id: 'c', profile: 'work', page_id: 'p', text, state: 'live', deleted: 0, at: 1 }] as never[];
    const pages = [
      { id: 'p', profile: 'work', title: 'Platform', summary: '', deleted: 0, state: 'live', updated_at: 1 },
    ] as never[];
    const [hit] = searchAll({ ...data([]), facts, pages }, 'gateway').wiki.hits.filter((h) => h.id === 'c');
    expect(hit.title).toBe(text);
    expect(hit.titleHits?.[0]).toBe(text.indexOf('gateway'));
  });

  it('show a meeting, page or job snippet only when the title has no hit', () => {
    const base = { profile: 'work', deleted: 0, state: 'live', updated_at: 1 };
    const meetings = [{ ...base, id: 'm', title: 'Gateway sync', notes: 'the gateway notes', starts_at: 1 }] as never[];
    const pages = [
      { ...base, id: 'title', title: 'Gateway', summary: 'the gateway' },
      { ...base, id: 'body', title: 'Platform', summary: 'the gateway' },
    ] as never[];
    const jobs = [{ ...base, id: 'j', name: 'Gateway check', prompt: 'check the gateway' }] as never[];
    const r = searchAll({ ...data([]), meetings, pages, jobs }, 'gateway');
    expect([...r.meetings.hits, ...r.wiki.hits, ...r.jobs.hits].map((h) => [h.id, h.snippet])).toEqual([
      ['m', ''],
      ['title', ''],
      ['body', 'the gateway'],
      ['j', ''],
    ]);
  });

  it('bold the matched words in the title and snippet', () => {
    const notes = { ...row('a', 'open', null), title: 'Send invoice', text: 'ask Kari about the invoice' } as ItemRow;
    const group = searchAll(data([notes]), 'invoice is:open', {}, 1000, String).tasks;
    const html = renderToStaticMarkup(<Hits label="Tasks and notes" group={group} open={() => {}} onAll={() => {}} />);
    expect(html).toContain('Send <b>i</b><b>n</b><b>v</b><b>o</b><b>i</b><b>c</b><b>e</b>');
    expect(html).not.toContain('Kari');
    expect(html).not.toContain('<b>s</b>');
    const other = { ...notes, title: 'Ask Kari' } as ItemRow;
    const only = renderToStaticMarkup(
      <Hits
        label="Tasks and notes"
        group={searchAll(data([other]), 'invoice', {}, 1000, String).tasks}
        open={() => {}}
        onAll={() => {}}
      />,
    );
    expect(only).toContain('the <b>i</b>');
  });

  it('show Done in the meta and no profile under Show Work', () => {
    const group = {
      hits: [{ id: 'c', profile: 'work', title: 'Ship c', snippet: '', state: 'Done 1 Dec', done: true }],
      total: 1,
    };
    const html = renderToStaticMarkup(
      <Hits label="Tasks and notes" group={group} open={() => {}} onAll={() => {}} all={false} />,
    );
    expect(html).toContain('Done 1 Dec');
    expect(html).not.toContain('Work');
    expect(html).toContain('past');
    expect(
      renderToStaticMarkup(<Hits label="Tasks and notes" group={group} open={() => {}} onAll={() => {}} />),
    ).toContain('Work');
  });

  it('show one scope at a time and pick a scope from Show all', () => {
    const tasks = Array.from({ length: 12 }, (_, i) => row(`t${i}`, 'open', null));
    const meetings = Array.from({ length: 7 }, (_, i) => ({
      id: `m${i}`,
      profile: 'work',
      title: `Ship review ${i}`,
      starts_at: i,
      deleted: 0,
    })) as never[];
    const groups = (scope: string): ScopeGroup[] => {
      const r = searchAll({ ...data(tasks), meetings }, 'ship', scope === 'all' ? {} : { [scope]: SCOPE_PAGE });
      return [
        { key: 'tasks', label: 'Tasks and notes', group: r.tasks, open: () => {} },
        { key: 'meetings', label: 'Meetings', group: r.meetings, open: () => {} },
        { key: 'jobs', label: 'Jobs', group: r.jobs, open: () => {} },
      ];
    };
    const html = renderToStaticMarkup(
      <SearchResults
        groups={groups('tasks')}
        scope="tasks"
        all={false}
        query="ship"
        setQuery={() => {}}
        onScope={() => {}}
        onMore={() => {}}
      />,
    );
    expect(html.match(/class="lr lr-nav/g)?.length).toBe(12);
    expect(html).not.toContain('Ship review');
    expect(html).toContain('All<span class="seg-count">19</span>');
    expect(html).not.toContain('Jobs');
    let picked = '';
    const out = SearchResults({
      groups: groups('all'),
      scope: 'all',
      all: false,
      query: 'ship',
      setQuery: () => {},
      onScope: (s) => (picked = s),
      onMore: () => {},
    }) as ReactElement<{ children: ReactElement[] }>;
    const hits = (out.props.children[1] as unknown as ReactElement<{ label: string; onAll: () => void }>[]).find(
      (h) => h.props.label === 'Meetings',
    )!;
    hits.props.onAll();
    expect(picked).toBe('meetings');
  });

  it('show the filter chips under All and Tasks, and with no matches, and a tap keeps the scope', () => {
    const r = searchAll(data([row('a', 'open', null)]), 'ship');
    const groups: ScopeGroup[] = [
      { key: 'tasks', label: 'Tasks and notes', group: r.tasks, open: () => {} },
      { key: 'meetings', label: 'Meetings', group: r.meetings, open: () => {} },
    ];
    const html = (scope: 'all' | 'tasks' | 'meetings', gs = groups) =>
      renderToStaticMarkup(
        <SearchResults
          groups={gs}
          scope={scope}
          all={false}
          query="ship"
          setQuery={() => {}}
          onScope={() => {}}
          onMore={() => {}}
        />,
      );
    expect(html('all')).toContain('fb-chips');
    expect(html('tasks')).toContain('fb-chips');
    expect(html('meetings')).not.toContain('fb-chips');
    expect(
      html(
        'meetings',
        groups.map((g) => ({ ...g, group: { hits: [], total: 0 } })),
      ),
    ).toContain('fb-chips');
    let q = '';
    let scope = 'tasks';
    const out = SearchResults({
      groups,
      scope: 'tasks',
      all: false,
      query: 'ship',
      setQuery: (v) => (q = v),
      onScope: (s) => (scope = s),
      onMore: () => {},
    }) as ReactElement<{ children: ReactElement[] }>;
    (out.props.children[0] as ReactElement<{ onToggle: (k: string) => void }>).props.onToggle('is:open');
    expect(q).toBe('ship is:open');
    expect(scope).toBe('tasks');
  });

  it('show recent searches and recently opened on a blank field, and a tap fills the field', () => {
    const items = [row('a', 'open', -86_400_000), { ...row('b', 'done', null), profile: 'personal' } as ItemRow];
    const meetings = [{ id: 'm1', profile: 'work', title: 'Rollout check-in', starts_at: 0, deleted: 0 }] as never[];
    const opened = openedHits(
      ['task:work:a', 'task:work:gone', 'meeting:work:m1', 'task:personal:b'],
      { items, meetings, pages: [], jobs: [] },
      1000,
      String,
    );
    expect(opened.map((h) => [h.kind, h.id, h.state])).toEqual([
      ['task', 'a', 'Overdue'],
      ['meeting', 'm1', undefined],
      ['task', 'b', expect.stringMatching(/^Done /)],
    ]);
    let filled = '';
    const props = {
      recent: { queries: ['claude is:open', 'rollout plan'], opened: [] },
      opened,
      all: true,
      onQuery: (q: string) => (filled = q),
      onOpen: () => {},
      onClear: () => {},
    };
    const html = renderToStaticMarkup(<SearchStart {...props} />);
    expect(html).toContain('Recent searches');
    expect(html).toContain('Recently opened');
    expect(html).toContain('<span class="sr-tok">is:open</span>');
    expect(html).toContain('Ship a');
    expect(html).toContain('Rollout check-in');
    expect(html.match(/>Clear</g)?.length).toBe(2);
    const find = (el: unknown): ReactElement<{ 'aria-label'?: string; onClick?: () => void }> | undefined => {
      if (Array.isArray(el)) return el.map(find).find(Boolean);
      if (!el || typeof el !== 'object' || !('props' in el)) return undefined;
      const e = el as ReactElement<{ 'aria-label'?: string; children?: unknown }>;
      return e.props['aria-label'] === 'rollout plan' ? e : find(e.props.children);
    };
    find(SearchStart(props))!.props.onClick!();
    expect(filled).toBe('rollout plan');
    expect(renderToStaticMarkup(<SearchStart {...props} recent={{ queries: [], opened: [] }} opened={[]} />)).toBe('');
  });
});

describe('Search recents live', () => {
  afterEach(() => unstubAllGlobals());

  it('follow a palette open in this tab and a change from another tab', () => {
    const data = new Map<string, string>();
    stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
    stubGlobal('window', new EventTarget());
    stubGlobal(
      'StorageEvent',
      class extends Event {
        key: string | null;
        constructor(t: string, i: { key?: string } = {}) {
          super(t);
          this.key = i.key ?? null;
        }
      },
    );
    const items = [row('a', 'open', null), row('b', 'open', null)];
    let recent: SearchRecent = loadRecent();
    const start = () =>
      renderToStaticMarkup(
        <SearchStart
          recent={recent}
          opened={openedHits(recent.opened, { items, meetings: [], pages: [], jobs: [] }, 1000, String)}
          all
          onQuery={() => {}}
          onOpen={() => {}}
          onClear={() => {}}
        />,
      );
    const stop = watchRecent((r) => (recent = r));
    expect(start()).toBe('');
    rememberPicked('', 'task:work:a');
    expect(start()).toContain('Recently opened');
    expect(start()).toContain('Ship a');
    data.set(RECENT, JSON.stringify({ queries: [], opened: ['task:work:b'] }));
    window.dispatchEvent(new StorageEvent('storage', { key: RECENT }));
    expect(start()).toContain('Ship b');
    stop();
    rememberPicked('', 'task:work:a');
    expect(start()).not.toContain('Ship a');
  });
});

describe('Search keyboard', () => {
  it('moves through the rows and back to the field', () => {
    expect(nextHit(3, -1, 1)).toBe(0);
    expect(nextHit(3, 0, 1)).toBe(1);
    expect(nextHit(3, 2, 1)).toBe(2);
    expect(nextHit(3, 1, -1)).toBe(0);
    expect(nextHit(3, 0, -1)).toBe(-1);
    expect(nextHit(3, -1, -1)).toBe(-1);
    expect(nextHit(0, -1, 1)).toBe(-1);
  });

  it('marks hit rows and the show buttons for the keyboard', () => {
    const group = { hits: [{ id: 'a', profile: 'work', title: 'Ship a', snippet: '' }], total: 9 };
    const html = renderToStaticMarkup(<Hits label="Tasks and notes" group={group} open={() => {}} onAll={() => {}} />);
    expect(html).toContain('data-hit');
    expect(html).toMatch(/class="sr-more"><button/);
  });
});
