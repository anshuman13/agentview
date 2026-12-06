import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import * as data from './data';
import * as addSheet from './tasks/AddSheet';
import * as actions from './useActions';
import * as replies from './overview/ReplyQueue';
import type { ReactElement } from 'react';
import type { ItemRow } from './data/sync';
import type { Meeting } from './wiki/data/wiki';

const mocks = {
  needs: [] as unknown[],
  queue: [] as unknown[],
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
vi.mock('./overview/ReplyQueue', () => ({ ...replies, replyQueue: () => mocks.queue }));
vi.mock('./overview/Review', () => ({ Review: () => null }));
vi.mock('./overview/CalendarSyncNotice', () => ({ CalendarSyncNotice: () => null }));
const realView = await import('./view');
const view = { calls: [] as unknown[] };
vi.mock('./view', () => ({
  ...realView,
  setView: (v: unknown) => {
    view.calls.push(v);
  },
}));
const realNeedsYou = await import('./NeedsYou');
vi.mock('./NeedsYou', () => ({ useNeedsYou: () => ({ rows: mocks.needs }), needLine: realNeedsYou.needLine }));
const realSheet = await import('./overview/NeedsYouSheet');
vi.mock('./overview/NeedsYouSheet', () => ({ ...realSheet, NeedsYouSheet: () => null }));
const askRows: { title: string; onClick: () => void }[] = [];
vi.mock('./AskRow', () => ({
  AskRow: (p: { title: string; onClick: () => void }) => {
    askRows.push(p);
    return (
      <div className="ov-ask">
        <button type="button">{p.title}</button>
      </div>
    );
  },
}));

const { Overview } = await import('./Overview');
const { doneCount, riskNotes, TodayList } = await import('./overview/TodayList');
const { todayTaskText } = await import('./tasks/taskMeta');
const { doToday, UpNext } = await import('./overview/UpNext');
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
  return renderToStaticMarkup(<Overview s={s as never} dueToday={dueToday} onPrep={() => {}} onAsk={vi.fn()} />);
};

describe('Overview', () => {
  it('shows one empty state with the next dated task as the hint on an empty day', () => {
    mocks.needs = [];
    mocks.queue = [];
    const html = render({ later: [task('t', 'Plan trip', now + 3 * 86400000)] });
    expect(html).toContain('Nothing today');
    expect(html).toContain('Next: ');
    expect(html).toContain('Plan trip');
    expect(html).not.toContain('Up next');
    expect(html).not.toContain('Needs you');
  });

  it('names the next meeting by clock time and a dated task by morning in the empty-day hint', () => {
    mocks.needs = [];
    mocks.queue = [];
    const ten = new Date();
    ten.setHours(10, 0, 0, 0);
    setSystemTime(ten);
    try {
      const nine = new Date(ten);
      nine.setDate(nine.getDate() + 1);
      nine.setHours(9, 0, 0, 0);
      const standup = meeting('s', 'Standup', nine.getTime());
      expect(render({ nextLater: standup })).toContain('Nothing today. Next: tomorrow 09:00 Standup');
      const early = { ...standup, starts_at: nine.getTime() + 3600000 } as Meeting;
      expect(render({ nextLater: early, later: [task('t', 'Pay rent', nine.getTime())] })).toContain(
        'Nothing today. Next: tomorrow morning Pay rent',
      );
    } finally {
      setSystemTime();
    }
  });

  it('names an untitled meeting Untitled in the empty-day hint', () => {
    mocks.needs = [];
    mocks.queue = [];
    const ten = new Date();
    ten.setHours(10, 0, 0, 0);
    setSystemTime(ten);
    try {
      const two = new Date(ten);
      two.setHours(14, 0, 0, 0);
      const m = { ...meeting('u', '', two.getTime()), title: null } as unknown as Meeting;
      expect(render({ nextLater: m })).toContain('Nothing today. Next: 14:00 Untitled');
      expect(render({ nextLater: { ...m, title: '  ' } })).toContain('Nothing today. Next: 14:00 Untitled');
    } finally {
      setSystemTime();
    }
  });

  it('titles an untitled Up next meeting Untitled', () => {
    const m = { ...meeting('u', '', at(30)), title: null } as unknown as Meeting;
    const html = render({ next: m, meetingsToday: [m] });
    expect(html).toContain('Untitled');
    expect(html).not.toContain('>Meeting<');
    const blank = { ...m, title: '  ' };
    expect(render({ next: blank, meetingsToday: [blank] })).toContain('Untitled');
  });

  it('titles an untitled Just ended meeting Untitled in Up next', () => {
    const m = { ...meeting('e', '', at(-30)), title: null } as unknown as Meeting;
    mocks.needs = [{ kind: 'justEnded', meeting: m, actions: [], keys: ['meeting:work:e'] }];
    try {
      const html = render({ later: [] });
      expect(html).toContain('Untitled');
      expect(html).toContain('Just ended');
      mocks.needs = [{ kind: 'justEnded', meeting: { ...m, title: '  ' }, actions: [], keys: ['meeting:work:e'] }];
      expect(render({ later: [] })).toContain('Untitled');
    } finally {
      mocks.needs = [];
    }
  });

  it('puts the next meeting in Up next and the later ones in Today', () => {
    const a = meeting('a', 'Standup', at(30)),
      b = meeting('b', 'Review', at(120));
    const html = render({ next: a, meetingsToday: [a, b] });
    expect(html).toContain('Up next');
    expect(html).toContain('Standup');
    expect(html).not.toContain('2 people');
    expect(html).toContain('Starts in 30 min');
    expect(html).not.toContain('Live');
    expect(html).not.toContain('>Prep<');
    expect(html).toContain('aria-label="More"');
    expect(html).toContain('>Today<');
    expect(html.match(/>Review</g)).toHaveLength(1);
    expect(html.match(/>Standup</g)).toHaveLength(1);
  });

  it('shows Join and Starts in N min for a linked meeting in the 10 minute window only', () => {
    const linked = (url?: string, min = 5) => ({ ...meeting('a', 'Standup', at(min)), calendar_url: url }) as Meeting;
    const today = (m: Meeting) => render({ next: meeting('n', 'Early', at(-5)), meetingsToday: [m] });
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

  it('shows the Ends in countdown and Live badge on a running Up next meeting', () => {
    const html = render({ next: meeting('r', 'Standup', at(-10)), meetingsToday: [] });
    expect(html).toContain('Ends in 20 min');
    expect(html).toContain('Live');
  });

  it('puts the first task due today in Up next with Done when no meeting is left, and overdue tasks only in Today', () => {
    const first = task('1', 'Send invoice', at(10)),
      second = task('2', 'Call back', at(60)),
      old = task('3', 'Renew pass', at(-3000));
    const html = render({ overdue: [old] }, [second, first]);
    expect(html).toContain('Up next');
    expect(html).toContain('>Done<');
    expect(html.indexOf('Send invoice')).toBeLessThan(html.indexOf('Call back'));
    expect(html).toContain('badge late');
    expect(html).not.toContain('Nothing today');
  });

  it('puts Up next before the Morning brief section, open before 12:00 and folded from 12:00', () => {
    const at9 = new Date();
    at9.setHours(9, 0, 0, 0);
    setSystemTime(at9);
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
      const first = task('1', 'Send invoice', Date.now() + 600000);
      const html = render({}, [first]);
      expect(html.indexOf('Up next')).toBeGreaterThan(-1);
      expect(html.indexOf('Up next')).toBeLessThan(html.indexOf('Morning brief'));
      expect(html).toContain('4 meetings and 6 tasks today');
      setSystemTime(new Date(at9).setHours(12, 0, 0, 0));
      const after = render({}, [first]);
      expect(after).toContain('Morning brief');
      expect(after).not.toContain('4 meetings and 6 tasks today');
    } finally {
      mocks.briefs = [];
      setSystemTime();
    }
  });

  it('folds three or more overdue tasks into one Today row with Move N overdue to today in the header', () => {
    mocks.needs = [];
    mocks.queue = [];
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
    mocks.needs = [];
    mocks.queue = [];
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
      expect(html).not.toContain('Needs you');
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

  it('merges Needs you into Up next: needs lead the meeting, 2 more opens the sheet, the hint shows with needs only', () => {
    const chat = (id: string, name: string) => ({
      kind: 'dm',
      chat: { profile: 'work', id, name, last_at: now, summary: 'Ping', url: null },
      keys: [`chat:work:${id}`],
    });
    const ended = {
      kind: 'justEnded',
      meeting: meeting('e', 'Design sync', at(-60)),
      actions: [],
      keys: ['meeting:work:e'],
    };
    mocks.needs = [chat('a', 'Ada'), ended, chat('b', 'Bo')];
    mocks.queue = [
      { id: 'q', profile: 'work', title: 'Review PR', people: 'Cy', source: 'slack' },
      { id: 'r', profile: 'work', title: 'Sign form', people: 'Di', source: 'slack' },
    ];
    const a = meeting('a', 'Standup', at(30));
    const html = render({ next: a, meetingsToday: [a] });
    expect(html).not.toContain('Needs you');
    expect(html.match(/Up next/g)).toHaveLength(1);
    expect(html.indexOf('Design sync')).toBeLessThan(html.indexOf('Ada'));
    expect(html.indexOf('Bo')).toBeLessThan(html.indexOf('2 more'));
    expect(html.indexOf('2 more')).toBeLessThan(html.indexOf('Standup'));
    expect(html).not.toContain('Review PR');
    expect(html).toContain('>5<');
    let opened = 0;
    askRows.length = 0;
    renderToStaticMarkup(
      <UpNext
        rows={[{ kind: 'more', count: 2 }]}
        count={5}
        need={() => null}
        onMore={() => {
          opened++;
        }}
        now={now}
        onPrep={() => {}}
      />,
    );
    askRows.find((r) => r.title === '2 more')!.onClick();
    expect(opened).toBe(1);
    const blank = task('b', '', null);
    expect(
      renderToStaticMarkup(
        <UpNext
          rows={[{ kind: 'task' }]}
          count={0}
          need={() => null}
          onMore={() => {}}
          task={blank}
          undated
          now={now}
          onPrep={() => {}}
        />,
      ),
    ).toContain('>Untitled</button>');
    mocks.needs = [{ kind: 'wiki', count: 3, keys: ['wiki-claims'] }];
    mocks.queue = [];
    const only = render({ later: [] });
    expect(only).toContain('Up next');
    expect(only).toContain('Nothing today');
    expect(only).not.toContain('New task');
    mocks.needs = [];
    expect(render({ later: [] })).not.toContain('Up next');
  });

  it('puts the main action inline: Dismiss dismisses the DM, Run again is off for a job that cannot run, wiki has none', () => {
    const calls: string[] = [];
    const n = {
      runAgain: () => calls.push('run'),
      dismissChat: (c: { id: string }) => calls.push(`dismiss:${c.id}`),
    } as never;
    type Btn = ReactElement<{ children: string; disabled?: boolean; onClick: () => void }>;
    const dm = realSheet.needButton(
      { kind: 'dm', chat: { profile: 'work', id: 'a', name: 'Ada' }, keys: ['chat:work:a'] } as never,
      n,
    ) as Btn;
    expect(dm.props.children).toBe('Dismiss');
    dm.props.onClick();
    expect(calls).toEqual(['dismiss:a']);
    const job = (canRun: boolean) =>
      realSheet.needButton(
        { kind: 'failedJob', job: { name: 'Digest' }, run: {}, canRun, keys: ['job:j'] } as never,
        n,
      ) as Btn;
    expect(job(false).props).toMatchObject({ children: 'Run again', disabled: true });
    expect(job(true).props.disabled).toBe(false);
    expect(realSheet.needButton({ kind: 'wiki', count: 2, keys: ['wiki-claims'] } as never, n)).toBeUndefined();
    mocks.needs = [
      { kind: 'justEnded', meeting: meeting('e', 'Design sync', at(-60)), actions: [], keys: ['meeting:work:e'] },
    ];
    expect(render({ later: [] })).toContain('Copy follow-up');
    mocks.needs = [];
  });

  it('titles a blank Today task Untitled and gives an overdue row its due text as the meta', () => {
    const late = todayTaskText(task('l', '', now - 3 * 86400000), true, 'At risk', { origin: 'Slack' }, now);
    expect(late).toEqual({ title: 'Untitled', due: '3d late', meta: undefined });
    const today = todayTaskText(task('t', 'Send invoice', null), false, undefined, { origin: 'Slack' }, now);
    expect(today).toEqual({ title: 'Send invoice', due: null, meta: 'Slack' });
    const html = render({ overdue: [task('o', 'Renew pass', now - 3 * 86400000)] });
    expect(html).toContain('as-due late">3d late<');
  });

  it('shows 5 rows then N more in Tasks and N without a date, which open Tasks', () => {
    mocks.needs = [];
    mocks.queue = [];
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
        meetings: [],
        overdue: [],
        tasks: rows,
        pick: { meeting: null, task: null, lead: null },
        risk: new Map(),
        now,
      }),
      '4 more in Tasks',
    ).onClick();
    expect(view.calls).toEqual([{ list: 'tasks', open: null }]);
  });

  it('says how many actions recent meetings left and opens Tasks at the open Unassigned section', () => {
    mocks.needs = [];
    mocks.queue = [];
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
      countLink(
        TodayList({
          meetings: [],
          overdue: [],
          tasks: [],
          pick: { meeting: null, task: null, lead: null },
          risk: new Map(),
          now,
          unassigned: 6,
        }),
        '6 from recent meetings',
      ).onClick();
      expect(view.calls).toEqual([{ list: 'tasks', open: null }]);
      expect(saved['codex.fold.tasks-unassigned']).toBe('true');
      expect(scrolled).toEqual(['tasks-unassigned']);
    } finally {
      unstubAllGlobals();
    }
  });

  it('puts a timed task before a meeting that is more than 60 minutes away, and never an undated one', () => {
    mocks.needs = [];
    mocks.queue = [];
    const day = new Date(now);
    day.setHours(8, 30, 0, 0);
    const t0 = day.getTime(),
      min = (m: number) => t0 + m * 60000;
    setSystemTime(t0);
    try {
      const standup = meeting('a', 'Standup', min(90));
      const html = render({ next: standup, meetingsToday: [standup] }, [
        task('u', 'Undated chore', null),
        task('t', 'Send invoice', min(60)),
      ]);
      const up = html.slice(html.indexOf('Up next'), html.indexOf('>Today<'));
      expect(up.indexOf('Send invoice')).toBeGreaterThan(-1);
      expect(up.indexOf('Send invoice')).toBeLessThan(up.indexOf('Standup'));
      expect(up).not.toContain('Undated chore');
    } finally {
      setSystemTime();
    }
  });

  it('lists a date-only task in Today with no 09:00 and says Nothing timed left today when only undated tasks remain', () => {
    mocks.needs = [];
    mocks.queue = [];
    const day = new Date(now);
    day.setHours(8, 30, 0, 0);
    const t0 = day.getTime(),
      min = (m: number) => t0 + m * 60000;
    setSystemTime(t0);
    try {
      const standup = meeting('a', 'Standup', min(90));
      const html = render({ next: standup, meetingsToday: [standup] }, [task('d', 'Date-only chore', min(30))]);
      const today = html.slice(html.indexOf('>Today<'));
      expect(html.slice(html.indexOf('Up next'), html.indexOf('>Today<'))).not.toContain('Date-only chore');
      expect(today).toContain('Date-only chore');
      expect(html).not.toContain('09:00');
      const empty = render({}, [task('d', 'Date-only chore', min(30))]);
      expect(empty).toContain('Nothing timed left today');
    } finally {
      setSystemTime();
    }
  });

  it('leads Up next with the first undated task, No date and Do today, which moves it to today 09:00', () => {
    mocks.needs = [];
    mocks.queue = [];
    const day = new Date(now);
    day.setHours(18, 40, 0, 0);
    const t0 = day.getTime();
    setSystemTime(t0);
    try {
      const html = render({}, [task('u1', 'Write the note', null), task('u2', 'Review the plan', null)]);
      const up = html.slice(html.indexOf('Up next'), html.indexOf('>Today<'));
      expect(up).toContain('Write the note');
      expect(up).not.toContain('Review the plan');
      expect(up).toContain('No date');
      expect(up).toContain('Do today');
      expect(up).not.toContain('Nothing timed left today');
      expect(html).toContain('2 without a date');
      mocks.meetings = [{ id: 'm1', profile: 'work', title: 'AI training next steps', starts_at: 0 }];
      const fromMeeting = render({}, [{ ...task('u1', 'Write the note', null), meeting_id: 'm1' } as ItemRow]);
      mocks.meetings = [];
      expect(fromMeeting.slice(fromMeeting.indexOf('Up next'), fromMeeting.indexOf('>Today<'))).toContain(
        'No date · AI training next steps',
      );
      const withDated = render({}, [
        task('u1', 'Write the note', null),
        task('d', 'Date-only chore', new Date(t0).setHours(9, 0, 0, 0)),
      ]);
      expect(withDated.slice(withDated.indexOf('Up next'), withDated.indexOf('>Today<'))).toContain(
        'Nothing timed left today',
      );
      const edits: unknown[] = [];
      doToday(
        {
          edit: (_r, p) => {
            edits.push(p);
          },
        },
        task('u1', 'Write the note', null),
        t0,
      );
      expect(edits).toEqual([{ at: new Date(t0).setHours(9, 0, 0, 0), rolls: null, rolled_from: null }]);
    } finally {
      setSystemTime();
    }
  });

  it('shows N of M done in the Today header and only when something is done', () => {
    mocks.needs = [];
    mocks.queue = [];
    const done = ['a', 'b', 'c'].map((id) => ({ ...task(id, `Done ${id}`, at(-60)), status: 'done' }) as ItemRow);
    const open = Array.from({ length: 5 }, (_, i) => task(`o${i}`, `Chore ${i}`, at(10 + i)));
    expect(render({ doneToday: done }, open)).toContain('3 of 8 done');
    expect(render({}, open)).not.toContain(' done<');
    expect(doneCount(3, 5)).toBe('3 of 8 done');
    expect(doneCount(0, 5)).toBeUndefined();
  });

  it('never makes a done task the Up next card', () => {
    mocks.needs = [];
    mocks.queue = [];
    const finished = { ...task('d', 'Finished job', at(5)), status: 'done' } as ItemRow;
    const html = render({}, [finished]);
    expect(html).not.toContain('Finished job');
    expect(html).toContain('Nothing today');
  });

  it('heads the morning brief with what is left now and keeps the stored text as the At 08:00 line', () => {
    mocks.needs = [];
    mocks.queue = [];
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
      mocks.briefs = [
        {
          id: 'b',
          profile: 'work',
          kind: 'morning',
          text: 'Morning. 2 meetings and 2 tasks today',
          rows: JSON.stringify(rows),
          from_at: day,
          to_at: hour(8),
          deleted: 0,
        },
      ];
      const html = render({});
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

  it('renders no row badge in the Needs you sheet', async () => {
    const { NeedsYou } = realNeedsYou;
    const rows = [
      {
        kind: 'dm',
        chat: { profile: 'work', id: 'c', name: 'Ada', last_at: now, summary: 'Ping', url: null },
        keys: [],
      },
      { kind: 'slack', x: { title: 'Reply to Bo', why: 'asked twice', url: null }, profile: 'work', keys: ['s'] },
    ];
    const html = renderToStaticMarkup(<NeedsYou n={{ rows } as never} now={now} onShowOld={() => {}} />);
    expect(html).toContain('Reply to Bo');
    expect(html).not.toMatch(/class="badge (?!quiet)/);
  });
});
