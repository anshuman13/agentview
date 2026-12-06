import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import * as data from './data';
import * as addSheet from './tasks/AddSheet';
import * as actions from './useActions';
import type { ReactElement } from 'react';
import type { ItemRow } from './data/sync';
import type { Meeting } from './wiki/data/wiki';

const mocks = {
  meetings: [] as unknown[],
  items: [] as unknown[],
  briefs: [] as unknown[],
};

const react = createRequire(import.meta.url)('react') as typeof import('react');
vi.mock('react', () => {
  const real = react;
  const { useSyncExternalStore } = real;
  return {
    ...real,
    useSyncExternalStore: (subscribe: never, get: () => unknown) => useSyncExternalStore(subscribe, get, get),
  };
});
vi.mock('./data', () => ({
  ...data,
  useAssistantData: () => ({ items: mocks.items, briefs: mocks.briefs, meetings: mocks.meetings }),
  useAssistantTable: () => mocks.meetings,
  useAssistantStore: () => ({}),
  useSyncGate: () => ({ loading: false }),
}));
vi.mock('./useActions', () => ({ ...actions, useActions: () => ({}) }));
vi.mock('./tasks/AddSheet', () => ({ ...addSheet, AddSheet: () => null }));
vi.mock('./overview/Review', () => ({ Review: () => null }));
vi.mock('./overview/CalendarSyncNotice', () => ({ CalendarSyncNotice: () => null }));
vi.mock('./overview/StatusLine', () => ({ StatusLine: () => null, markTasksSeen: () => undefined }));
const realView = await import('./view');
const view = { calls: [] as unknown[] };
vi.mock('./view', () => ({
  ...realView,
  setView: (v: unknown) => {
    view.calls.push(v);
  },
}));
const { Overview } = await import('./Overview');
const { doneCount, riskNotes, TodayList } = await import('./overview/TodayList');
const { todayTaskText } = await import('./tasks/taskMeta');
const { todayRows } = await import('../../../shared/workspace/overview');
const { MorningSheet } = await import('./overview/MorningCard');
const { setSystemTime, stubGlobal, unstubAllGlobals } = await import('../../../testing');

// A fixed 14:00: from the real clock, at(10) could land on 09:00 sharp, which is how a date-only due is stored.
const now = new Date().setHours(14, 0, 0, 0);
beforeEach(() => setSystemTime(now));
afterEach(() => setSystemTime());
const at = (min: number) => now + min * 60000;
const task = (id: string, title: string, due: number | null) =>
  ({ id, profile: 'work', title, at: due, status: 'open' }) as unknown as ItemRow;
const meeting = (id: string, title: string, start: number) =>
  ({
    id: `cal:${id}`,
    profile: 'work',
    title,
    starts_at: start,
    ends_at: start + 1800000,
    room: 'Room 4',
    people: 'Ada, Bo',
  }) as unknown as Meeting;

// The link with this text in Today's dimmed line of counts.
const countLink = (tree: unknown, text: string) => {
  const line = (tree as ReactElement<{ children: ReactElement<{ children: unknown }>[] }>).props
    .children[2] as ReactElement<{
    children: ReactElement<{ children: [unknown, ReactElement<{ children: string; onClick: () => void }>] }>[];
  }>;
  return line.props.children.map((s) => s.props.children[1].props).find((p) => p.children === text)!;
};

const render = (
  over: {
    next?: Meeting;
    meetingsToday?: Meeting[];
    overdue?: ItemRow[];
    today?: ItemRow[];
    doneToday?: ItemRow[];
    later?: ItemRow[];
    nextLater?: Meeting;
    unassigned?: ItemRow[];
  },
  dueToday: ItemRow[] = [],
) => {
  const s = {
    next: undefined,
    meetingsToday: [],
    overdue: [],
    today: [],
    doneToday: [],
    later: [],
    nextLater: undefined,
    unassigned: [],
    ...over,
  };
  return renderToStaticMarkup(
    <Overview s={s as never} dueToday={dueToday} onAsk={vi.fn()} planning={false} onPlanned={vi.fn()} />,
  );
};

describe('Home', () => {
  it('shows one line and no Up next or Needs you on an empty day', () => {
    const html = render({ later: [task('t', 'Plan trip', now + 3 * 86400000)] });
    expect(html).toContain('Nothing for today');
    expect(html).not.toContain('Next: ');
    expect(html).not.toContain('Up next');
    expect(html).not.toContain('Needs you');
  });

  it('lists the next meeting and the later ones once each in Today', () => {
    const a = meeting('a', 'Standup', at(30)),
      b = meeting('b', 'Review', at(120));
    const html = render({ next: a, meetingsToday: [a, b] });
    expect(html).toContain('>Today<');
    expect(html).not.toContain('Up next');
    expect(html.match(/>Review</g)).toHaveLength(1);
    expect(html.match(/>Standup</g)).toHaveLength(1);
    expect(html.indexOf('Standup')).toBeLessThan(html.indexOf('Review'));
  });

  it('shows Join and Starts in N min for a linked meeting in the 10 minute window only', () => {
    const linked = (url?: string, min = 5) => ({ ...meeting('a', 'Standup', at(min)), calendar_url: url }) as Meeting;
    const today = (m: Meeting) => render({ meetingsToday: [m] });
    const html = today(linked('https://meet.example.com/x'));
    expect(html).toContain('Starts in 5 min');
    expect(html).toContain('>Join<');
    expect(html).toContain('href="https://meet.example.com/x"');
    for (const m of [linked(), linked('javascript:alert(1)'), linked('https://meet.example.com/x', 11)]) {
      const out = today(m);
      expect(out).not.toContain('Starts in');
      expect(out).not.toContain('>Join<');
    }
  });

  it('puts overdue tasks first in Today, then today in time order', () => {
    const first = task('1', 'Send invoice', at(10)),
      second = task('2', 'Call back', at(60)),
      old = task('3', 'Renew pass', at(-3000));
    const html = render({ overdue: [old] }, [second, first]);
    expect(html.indexOf('Renew pass')).toBeLessThan(html.indexOf('Send invoice'));
    expect(html.indexOf('Send invoice')).toBeLessThan(html.indexOf('Call back'));
    expect(html).toContain('badge late');
    expect(html).not.toContain('Nothing for today');
  });

  it('makes the unread morning brief the first Today row with its live headline, and drops it once opened', () => {
    const at9 = new Date();
    at9.setHours(9, 0, 0, 0);
    setSystemTime(at9);
    const saved: Record<string, string> = {};
    stubGlobal('localStorage', {
      getItem: (k: string) => saved[k] ?? null,
      setItem: (k: string, v: string) => {
        saved[k] = v;
      },
    });
    try {
      mocks.briefs = [
        {
          id: 'b1',
          profile: 'work',
          kind: 'morning',
          from_at: new Date(at9).setHours(0, 0, 0, 0),
          text: '4 meetings and 6 tasks today',
          rows: '[]',
        },
      ];
      const html = render({}, [task('1', 'Send invoice', Date.now() + 600000)]);
      expect(html).toContain('>Morning brief<');
      expect(html.indexOf('Morning brief')).toBeLessThan(html.indexOf('Send invoice'));
      expect(html).not.toContain('4 meetings and 6 tasks today');
      expect(render({})).not.toContain('Nothing for today');
      saved['codex:morning:dismissed'] = JSON.stringify(['workb1']);
      expect(render({})).not.toContain('Morning brief');
    } finally {
      mocks.briefs = [];
      unstubAllGlobals();
      setSystemTime();
    }
  });

  it('folds three or more overdue tasks into one Today row with Move N overdue to today in the header', () => {
    mocks.meetings = [];
    const late = ['a', 'b', 'c'].map((id) => task(id, `Late ${id}`, at(-3000)));
    const html = render({ overdue: late });
    expect(html).toContain('>3 overdue<');
    expect(html).toContain('<span class="badge late">Overdue</span>');
    expect(html).not.toContain('>Late<');
    expect(html).toContain('Move 3 overdue to today');
    expect(html).not.toContain('Late a');
    const two = render({ overdue: late.slice(0, 2) });
    expect(two).toContain('Late a');
    expect(two).not.toContain('overdue to today');
  });

  it('shows an at-risk task in Today with At risk leading its meta, and leaves out one with a meeting block ahead', () => {
    const wed = new Date(2026, 11, 2, 10, 0).getTime();
    setSystemTime(wed);
    try {
      const busy = { ...meeting('m', 'Offsite', wed), ends_at: wed + 7 * 3600_000 } as Meeting;
      const big = task('big', 'Write report ~3h', wed + 3 * 3600_000),
        soon = task('soon', 'Call bank', wed + 6 * 3600_000);
      mocks.meetings = [busy];
      const html = render({ today: [big, soon] }, [big, soon]);
      expect(html).toContain('Call bank');
      expect(html).toContain('>At risk · due 16:00 · 3h30 short<');
      const notes = riskNotes(
        [big, soon],
        [busy, { ...busy, id: 'block:soon', starts_at: wed + 8 * 3600_000, ends_at: wed + 8.5 * 3600_000 } as Meeting],
        wed,
      );
      expect(notes.get('workbig')).toStartWith('At risk · due');
      expect(notes.has('worksoon')).toBe(false);
      expect(riskNotes([big], [], wed).size).toBe(0);
    } finally {
      setSystemTime();
      mocks.meetings = [];
    }
  });

  it('reads the At risk estimate from the shown title of a task without a title', () => {
    const wed = new Date(2026, 11, 2, 16, 0).getTime();
    const memo = {
      ...task('memo', '', wed + 3600_000),
      title: null,
      text: 'Draft the Q3 memo ~4h',
    } as unknown as ItemRow;
    expect(riskNotes([memo], [], wed).get('workmemo')).toStartWith('At risk · due');
  });

  it('titles a blank Today task Untitled and gives an overdue row its due text as the meta', () => {
    const late = todayTaskText(task('l', '', now - 3 * 86400000), true, 'At risk', { origin: 'Slack' }, now);
    expect(late).toEqual({ title: 'Untitled', due: '3d late', meta: undefined });
    const today = todayTaskText(task('t', 'Send invoice', null), false, undefined, { origin: 'Slack' }, now);
    expect(today).toEqual({ title: 'Send invoice', due: null, meta: 'Slack' });
    const html = render({ overdue: [task('o', 'Renew pass', now - 3 * 86400000)] });
    expect(html).toContain('as-due late">3d late<');
  });

  it('shows 7 rows then N more in Tasks and N without a date, which open Tasks', () => {
    const rows = Array.from({ length: 9 }, (_, i) => task(`r${i}`, `Chore ${i}`, at(10 + i)));
    const a = meeting('a', 'Standup', at(5));
    const html = render({ next: a, meetingsToday: [a] }, [...rows, task('u', 'Undated chore', null)]);
    expect(html.indexOf('Standup')).toBeLessThan(html.indexOf('Chore 0'));
    expect(html).toContain('3 more in Tasks');
    expect(html).toContain('1 without a date');
    expect(html).not.toContain('Undated chore');
    expect(html).toContain('Chore 5');
    expect(html).not.toContain('Chore 6');
    view.calls.length = 0;
    countLink(
      TodayList({
        entries: [{ kind: 'more', count: 4 }],
        meetings: [],
        overdue: [],
        tasks: rows,
        risk: new Map(),
        now,
      }),
      '4 more in Tasks',
    ).onClick();
    expect(view.calls).toEqual([{ list: 'tasks', open: null }]);
  });

  it('says how many actions recent meetings left and opens Tasks at the open Unassigned section', () => {
    const day = 86400000;
    const act = (id: string, m: string) =>
      ({
        id,
        profile: 'work',
        title: id,
        at: null,
        status: 'unassigned',
        meeting_id: `cal:${m}`,
      }) as unknown as ItemRow;
    mocks.meetings = [meeting('new', 'Sync', now - 2 * day), meeting('old', 'Kickoff', now - 10 * day)];
    try {
      const html = render({ unassigned: [act('a1', 'new'), act('a2', 'new'), act('a3', 'old')] });
      expect(html).toContain('2 from recent meetings');
      expect(render({ unassigned: [act('a3', 'old')] })).not.toContain('from recent meetings');
    } finally {
      mocks.meetings = [];
    }
    const saved: Record<string, string> = {};
    const scrolled: string[] = [];
    stubGlobal('localStorage', {
      getItem: (k: string) => saved[k] ?? null,
      setItem: (k: string, v: string) => {
        saved[k] = v;
      },
    });
    stubGlobal('document', { getElementById: (id: string) => ({ scrollIntoView: () => scrolled.push(id) }) });
    try {
      view.calls.length = 0;
      const entries = todayRows([], [], [], { meeting: null, task: null, lead: null }, now, 6);
      countLink(
        TodayList({ entries, meetings: [], overdue: [], tasks: [], risk: new Map(), now }),
        '6 from recent meetings',
      ).onClick();
      expect(view.calls).toEqual([{ list: 'tasks', open: null }]);
      expect(saved['codex.fold.tasks-unassigned']).toBe('true');
      expect(scrolled).toEqual(['tasks-unassigned']);
    } finally {
      unstubAllGlobals();
    }
  });

  it('lists a date-only task in Today with no 09:00', () => {
    const day = new Date(now);
    day.setHours(8, 30, 0, 0);
    const t0 = day.getTime();
    setSystemTime(t0);
    try {
      const html = render({}, [task('d', 'Date-only chore', new Date(t0).setHours(9, 0, 0, 0))]);
      expect(html.slice(html.indexOf('>Today<'))).toContain('Date-only chore');
      expect(html).not.toContain('09:00');
    } finally {
      setSystemTime();
    }
  });

  it('shows N of M done in the Today header and only when something is done', () => {
    const done = ['a', 'b', 'c'].map((id) => ({ ...task(id, `Done ${id}`, at(-60)), status: 'done' }) as ItemRow);
    const open = Array.from({ length: 5 }, (_, i) => task(`o${i}`, `Chore ${i}`, at(10 + i)));
    expect(render({ doneToday: done }, open)).toContain('3 of 8 done');
    expect(render({}, open)).not.toContain(' done<');
    expect(doneCount(3, 5)).toBe('3 of 8 done');
    expect(doneCount(0, 5)).toBeUndefined();
  });

  it('never lists a done task', () => {
    const finished = { ...task('d', 'Finished job', at(5)), status: 'done' } as ItemRow;
    const html = render({}, [finished]);
    expect(html).not.toContain('Finished job');
    expect(html).toContain('Nothing for today');
  });

  it('heads the morning brief sheet with what is left now and keeps the stored text as the At 08:00 line', () => {
    const afternoon = new Date(2026, 11, 3, 11, 20).getTime(),
      day = new Date(2026, 11, 3).getTime(),
      hour = (h: number) => day + h * 3600_000;
    setSystemTime(afternoon);
    try {
      mocks.meetings = [
        { ...meeting('m1', 'Standup', hour(10)), id: 'm1' },
        { ...meeting('m2', 'Retro', hour(15)), id: 'm2' },
      ];
      mocks.items = [{ ...task('t1', 'Send invoice', null), status: 'done' }, task('t2', 'Write plan', null)];
      const rows = [
        { section: 'meetings', title: 'Standup', meta: '10:00-10:30', meeting: 'm1' },
        { section: 'meetings', title: 'Retro', meta: '15:00-15:30', meeting: 'm2' },
        { section: 'tasks', title: 'Send invoice', meta: '', item: 't1' },
        { section: 'tasks', title: 'Write plan', meta: '', item: 't2' },
      ];
      const brief = {
        id: 'b',
        profile: 'work',
        kind: 'morning',
        text: 'Morning. 2 meetings and 2 tasks today',
        rows: JSON.stringify(rows),
        from_at: day,
        to_at: hour(8),
        deleted: 0,
      } as never;
      mocks.briefs = [brief];
      expect(render({})).toContain('Now: 1 meeting left, 1 task open');
      const html = renderToStaticMarkup(
        <MorningSheet briefs={[brief]} filter="work" now={afternoon} onClose={vi.fn()} />,
      );
      expect(html).toContain('Now: 1 meeting left, 1 task open');
      expect(html).toContain('At 08:00: Morning. 2 meetings and 2 tasks today');
      expect(html).toContain('Retro (15:00-15:30)');
      expect(html).not.toContain('Standup (');
      expect(html).not.toContain('Send invoice');
    } finally {
      setSystemTime();
      mocks.meetings = [];
      mocks.items = [];
      mocks.briefs = [];
    }
  });
});
