import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import * as data from './data';
import * as addSheet from './tasks/AddSheet';
import * as actions from './useActions';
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
const { riskNotes } = await import('./overview/TodayList');
const { setSystemTime } = await import('../../../testing');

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
});
