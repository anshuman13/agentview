import { expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as data from '../data';
import type { ItemRow } from '../data/sync';

const meetings = [{ id: 'm1', profile: 'work', title: 'Mgmt ai training', starts_at: new Date(2026, 10, 24, 10).getTime() }];
vi.mock('../data', () => ({ ...data, useAssistantData: () => ({ items: [], meetings }), useAssistantStore: () => ({}) }));
const realView = await import('../view');
const snacks: string[] = [];
vi.mock('../view', () => ({ ...realView, showSnack: (text: string) => { snacks.push(text); } }));

const { UnassignedSection, notMineAll } = await import('./UnassignedGroup');

const row = (id: string, meeting: string | null) => ({ id, profile: 'work', title: `Action ${id}`, at: null, status: 'unassigned', meeting_id: meeting, deleted: 0 }) as unknown as ItemRow;

it('shows Unassigned folded with the row count', () => {
  const rows = Array.from({ length: 17 }, (_, i) => row(`a${i}`, i % 2 ? 'm1' : 'gone'));
  const html = renderToStaticMarkup(<UnassignedSection rows={rows} />);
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
  const update = vi.fn(async () => {});
  snacks.length = 0;
  notMineAll({ update, snapshot: () => ({ items: rows }) as never }, rows);
  expect(update.mock.calls).toEqual(rows.map((r) => [r, { status: 'dismissed' }]));
  expect(snacks).toEqual(['Moved 3 to Not mine']);
});
