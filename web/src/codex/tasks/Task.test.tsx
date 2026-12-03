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
