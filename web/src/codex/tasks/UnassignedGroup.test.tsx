import { expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as data from '../data';
import type { ItemRow } from '../data/sync';
import { stubGlobal } from '../../../../testing';

const now = new Date(2026, 11, 3, 19).getTime();
const daysAgo = (n: number) => now - n * 86_400_000;
const meetings = [
  { id: 'm1', profile: 'work', title: 'Mgmt ai training', starts_at: daysAgo(9) },
  { id: 'r1', profile: 'work', title: 'AI training next steps', starts_at: daysAgo(2) },
  { id: 'n1', profile: 'work', title: null, starts_at: daysAgo(1) },
  { id: 's1', profile: 'work', title: '  ', starts_at: daysAgo(1) },
  ...[10, 12, 15, 20].map((d, i) => ({ id: `o${i}`, profile: 'work', title: `Old ${i}`, starts_at: daysAgo(d) })),
];
vi.mock('../data', () => ({
  ...data,
  useAssistantData: () => ({ items: [], meetings }),
  useAssistantStore: () => ({}),
}));
const realView = await import('../view');
const snacks: string[] = [];
const realUi = await import('../../ui');
vi.mock('../../ui', () => ({
  ...realUi,
  toast: (text: string) => {
    snacks.push(text);
  },
}));

const { UnassignedSection, notMineAll, restoreAll } = await import('./UnassignedGroup');

const row = (id: string, meeting: string | null) =>
  ({
    id,
    profile: 'work',
    title: `Action ${id}`,
    at: null,
    status: 'unassigned',
    meeting_id: meeting,
    deleted: 0,
  }) as unknown as ItemRow;

it('shows Unassigned folded with the row count', () => {
  const rows = Array.from({ length: 17 }, (_, i) => row(`a${i}`, i % 2 ? 'm1' : 'gone'));
  const html = renderToStaticMarkup(<UnassignedSection rows={rows} now={now} />);
  expect(html).toContain('Unassigned');
  expect(html).toContain('>17<');
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain('Action a0');
});

it('shows nothing without unassigned rows', () => {
  expect(renderToStaticMarkup(<UnassignedSection rows={[]} />)).toBe('');
});

it('Not mine for all dismisses the meeting rows with one snack', () => {
  const rows = [row('a', 'm1'), row('b', 'm1'), row('c', 'm1')];
  const update = vi.fn(async (_r: unknown, _p: unknown) => {});
  snacks.length = 0;
  notMineAll({ update, snapshot: () => ({ items: rows }) as never }, rows);
  expect(update.mock.calls).toEqual(rows.map((r) => [r, { status: 'dismissed' }]));
  expect(snacks).toEqual(['Moved 3 to Not mine']);
});

it('puts groups older than a week in a closed fold with one Not mine for all', () => {
  stubGlobal('localStorage', {
    getItem: (k: string) => (k === 'codex.fold.tasks-unassigned' ? 'true' : null),
    setItem: () => {},
  });
  const old = ['m1', 'm1', 'm1', 'o0', 'o0', 'o1', 'o1', 'o2', 'o2', 'o3', 'o3'].map((m, i) => row(`o${i}`, m));
  const recent = [row('r0', 'r1'), row('r1', 'r1')];
  const html = renderToStaticMarkup(<UnassignedSection rows={[...recent, ...old]} now={now} />);
  expect(html).toContain('AI training next steps');
  expect(html).toContain('Action r0');
  expect(html).toContain('Older than a week');
  expect(html).toContain('11 actions from 5 meetings');
  expect(html).toContain('>11<');
  expect(html).not.toContain('Mgmt ai training');
  expect(html).not.toContain('Action o0');
  expect(html.match(/Not mine for all/g)).toHaveLength(2);
  const update = vi.fn(async (_r: unknown, _p: unknown) => {});
  snacks.length = 0;
  notMineAll({ update, snapshot: () => ({ items: old }) as never }, old);
  expect(update).toHaveBeenCalledTimes(11);
  expect(snacks).toEqual(['Moved 11 to Not mine']);
});

it('titles a titleless Unassigned row and Review row Untitled', async () => {
  stubGlobal('localStorage', {
    getItem: (k: string) => (k === 'codex.fold.tasks-unassigned' ? 'true' : null),
    setItem: () => {},
  });
  const blank = { ...row('u', 'r1'), title: '' } as ItemRow;
  expect(renderToStaticMarkup(<UnassignedSection rows={[blank]} now={now} />)).toContain('Untitled');
  const { ActionRow } = await import('../meetings/ActionRow');
  expect(renderToStaticMarkup(<ActionRow row={{ ...blank, status: 'suggested' } as ItemRow} />)).toContain('Untitled');
});

it('titles an untitled meeting group Untitled', () => {
  stubGlobal('localStorage', {
    getItem: (k: string) => (k === 'codex.fold.tasks-unassigned' ? 'true' : null),
    setItem: () => {},
  });
  const html = renderToStaticMarkup(<UnassignedSection rows={[row('n', 'n1')]} now={now} />);
  expect(html).toContain('>Untitled</button>');
  expect(html).not.toContain('Meeting<');
  expect(renderToStaticMarkup(<UnassignedSection rows={[row('s', 's1')]} now={now} />)).toContain('>Untitled</button>');
});

const dropped = (id: string, meeting: string | null) =>
  ({ ...row(id, meeting), status: 'dismissed', tags: 'auto-done was-unassigned aged-out' }) as unknown as ItemRow;

it('shows the Dropped after 14 days fold, also with no unassigned rows', () => {
  stubGlobal('localStorage', {
    getItem: (k: string) => (k === 'codex.fold.tasks-unassigned' ? 'true' : null),
    setItem: () => {},
  });
  const html = renderToStaticMarkup(
    <UnassignedSection rows={[]} dropped={[dropped('d0', 'o2'), dropped('d1', null)]} now={now} />,
  );
  expect(html).toContain('Unassigned');
  expect(html).toContain('Dropped after 14 days');
  expect(html).toContain('2 this week');
  expect(html).toContain('Restore all');
  expect(html).not.toContain('Action d0');
});

it('Restore all sends one patch per row back to unassigned with one snack', () => {
  const rows = [dropped('d0', 'o2'), dropped('d1', null)];
  const update = vi.fn(async (_r: unknown, _p: unknown) => {});
  snacks.length = 0;
  restoreAll({ update, snapshot: () => ({ items: rows }) as never }, rows);
  expect(update.mock.calls).toEqual(rows.map((r) => [r, { status: 'unassigned', tags: 'keep-open' }]));
  expect(snacks).toEqual(['2 back to unassigned']);
});

it('marks a dropped row on the meeting page', async () => {
  const { ActionRow } = await import('../meetings/ActionRow');
  expect(renderToStaticMarkup(<ActionRow row={dropped('d', 'o2')} />)).toContain('Dropped after 14 days');
  expect(
    renderToStaticMarkup(<ActionRow row={{ ...row('n', 'o2'), status: 'dismissed', text: 'plain' } as ItemRow} />),
  ).not.toContain('Dropped after 14 days');
});
