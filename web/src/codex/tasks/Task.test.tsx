import { expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as data from '../data';
import * as actions from '../useActions';
import type { ItemRow } from '../data/sync';

const meetings = [{ id: 'm1', profile: 'work', title: 'AI training next steps', starts_at: 0 }];
vi.mock('../data', () => ({ ...data, useAssistantTable: () => meetings }));
vi.mock('./taskKeys', () => ({ rowKey: () => {} }));
vi.mock('../useActions', () => ({ ...actions, useActions: () => ({}) }));

const { TaskRow } = await import('./Task');

const row = (over: Partial<ItemRow>) => ({ id: 'x', profile: 'work', title: 'Share the outline', at: null, status: 'open', text: null, priority: 0, source: null, people: null, meeting_id: null, tags: null, ...over }) as unknown as ItemRow;
const meta = (r: ItemRow) => renderToStaticMarkup(<TaskRow row={r} onOpen={() => {}} inDay />);

it('shows where a No date task came from', () => {
  expect(meta(row({ meeting_id: 'm1' }))).toContain('AI training next steps');
  expect(meta(row({ source: 'slack', people: 'Jorinde Stavseng · DM', priority: 3 }))).toContain('High · Slack · Jorinde Stavseng');
  expect(meta(row({ meeting_id: 'gone', source: 'action' }))).not.toContain('·');
});

it('keeps notes and done rows without an origin', () => {
  expect(meta(row({ status: 'done', meeting_id: 'm1' }))).not.toContain('AI training');
  expect(meta(row({ status: 'note', meeting_id: 'm1', text: 'First idea' }))).not.toContain('AI training');
});

it('puts Move to today after Open on an overdue task and keeps Tomorrow and Delete', async () => {
  const { TaskMenuItems } = await import('./TaskMenu');
  const items = (late: boolean) => [...renderToStaticMarkup(<TaskMenuItems row={row({})} late={late} onOpen={() => {}} />).matchAll(/<\/span>([^<]+)<\/button>|>([^<>]+)<\/button>/g)].map((m) => m[1] ?? m[2]);
  expect(items(true).slice(0, 2)).toEqual(['Open', 'Move to today']);
  expect(items(false)).toContain('Tomorrow');
  expect(items(false)).toContain('Delete');
  expect(items(false)).not.toContain('Move to today');
});

it('shows the marked snippet when a search hit is outside the title', async () => {
  const { searchMarks } = await import('./Task');
  const notes = row({ status: 'note', text: 'Ask about the walrus fund' });
  expect(searchMarks(notes, 'walrus #work @ola')).toEqual({ title: [], snip: { text: 'Ask about the walrus fund', hits: [14, 15, 16, 17, 18, 19] } });
  expect(searchMarks(row({ people: 'Ola Nordmann' }), 'nordmann')).toEqual({ title: [], snip: { text: 'Ola Nordmann', hits: [4, 5, 6, 7, 8, 9, 10, 11] } });
  expect(searchMarks(row({ text: 'outline draft' }), 'outline')).toEqual({ title: [10, 11, 12, 13, 14, 15, 16], snip: null });
  expect(searchMarks(row({ title: 'Share #work', text: 'work' }), '#work').title).toEqual([]);
  const html = renderToStaticMarkup(<TaskRow row={notes} onOpen={() => {}} mark="walrus" />);
  expect(html).toContain('<b>w</b>');
  expect(html).not.toContain('>Ask about the walrus fund<');
});

it('shows a Today row with its due text and Overdue badge, its risk note, or Untitled', () => {
  const now = Date.now();
  const today = (r: ItemRow, late: boolean, risk?: string) => renderToStaticMarkup(<TaskRow row={r} onOpen={() => {}} today={{ late, risk }} />);
  const late = today(row({ at: now - 3 * 86_400_000 }), true);
  expect(late).toContain('as-due late">3d late<');
  expect(late).toContain('<span class="badge late">Overdue</span>');
  expect(late).not.toContain('>Late<');
  expect(today(row({ at: now + 3_600_000 }), false, 'At risk · due 14:00 · 30m short')).toContain('At risk · due 14:00 · 30m short');
  expect(today(row({ title: '' }), false)).toContain('Untitled');
  expect(today(row({}), false)).not.toContain('Overdue');
});

it('puts the Overdue badge under the title in a stacked board row', () => {
  const r = row({ at: Date.now() - 86_400_000 });
  const stacked = renderToStaticMarkup(<TaskRow row={r} onOpen={() => {}} today={{ late: true }} stacked />);
  expect(stacked).toMatch(/class="ui-row-body">.*<span class="ui-row-below"><span class="badge late">Overdue<\/span>/);
  expect(stacked).not.toContain('ui-row-state');
  const plain = renderToStaticMarkup(<TaskRow row={r} onOpen={() => {}} today={{ late: true }} />);
  expect(plain).toMatch(/<span class="ui-row-state"><span class="badge late">Overdue<\/span>/);
  expect(stacked + plain).not.toContain('>Late<');
  expect(plain).not.toContain('ui-row-below');
});
