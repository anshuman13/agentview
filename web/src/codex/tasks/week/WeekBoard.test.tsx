import { expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as data from '../../data';
import * as actions from '../../useActions';
import type { ItemRow } from '../../data/sync';

vi.mock('../../data', () => ({ ...data, useAssistantTable: () => [] }));
vi.mock('../taskKeys', () => ({ rowKey: () => {} }));
vi.mock('../../useActions', () => ({ ...actions, useActions: () => ({}) }));

const { WeekBoard } = await import('./WeekBoard');

const now = new Date(2026, 11, 3, 12).getTime();
const day = (n: number, h = 10) => new Date(2026, 11, 3 + n, h).getTime();
const row = (id: string, at: number | null) =>
  ({ id, profile: 'work', title: `Task ${id}`, text: null, at, status: 'open', deleted: 0 }) as unknown as ItemRow;
const render = (tasks: ItemRow[], title: string | null = 'Design review') =>
  renderToStaticMarkup(
    <WeekBoard
      tasks={tasks}
      meetings={[{ id: 'm1', profile: 'work', title, starts_at: day(2, 14) }]}
      now={now}
      drag={null}
      onOpen={() => {}}
      start={() => () => {}}
      onRest={() => {}}
    />,
  );

it('shows 7 columns with the overdue task first in Today and Nothing planned on empty days', () => {
  const html = render([row('t', day(0, 15)), row('o', day(-2)), row('f', day(4)), row('l', day(20)), row('n', null)]);
  const cols = html.split('<section').slice(1);
  expect(cols).toHaveLength(7);
  expect(cols[0]).toContain('Today');
  expect(cols[0].indexOf('Task o')).toBeLessThan(cols[0].indexOf('Task t'));
  expect(cols[0]).toContain('<span class="badge late">Overdue</span>');
  expect(cols[2]).toContain('Design review');
  expect(cols[4]).toContain('Task f');
  expect(cols[1]).toContain('Nothing planned');
  expect(cols[0]).not.toContain('Nothing planned');
  expect(html).toContain('1 later</button>');
  expect(html).toContain('1 without a date</button>');
});

it('hides the rest line when nothing is later or undated', () => {
  expect(render([row('t', day(0, 15))])).not.toContain('tk-board-rest');
});

it('titles a blank meeting row Untitled', () => {
  expect(render([], '  ').split('<section')[3]).toContain('14:00</span> Untitled');
});

it('labels the drag with the shown title', () => {
  const start = vi.fn(() => () => {});
  const blank = { ...row('a', day(0, 15)), title: null, text: 'Draft the Q3 memo\nfor Kim' } as ItemRow;
  const empty = { ...row('b', day(0, 16)), title: '  ' } as ItemRow;
  renderToStaticMarkup(
    <WeekBoard
      tasks={[blank, empty]}
      meetings={[]}
      now={now}
      drag={null}
      onOpen={() => {}}
      start={start}
      onRest={() => {}}
    />,
  );
  expect(start.mock.calls.map((c) => (c as unknown[])[2])).toEqual(['Draft the Q3 memo', 'Untitled']);
});
