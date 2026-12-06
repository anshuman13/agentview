import { describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRef } from 'react';
import * as data from './data';
import type { ItemRow } from './data/sync';

const rows = [
  { id: 'a', profile: 'work', title: 'Book the vet', text: '', status: 'open', at: null, updated_at: 1, deleted: 0 },
  { id: 'b', profile: 'work', title: 'Vet invoice', text: '', status: 'done', at: null, updated_at: 2, deleted: 0 },
  {
    id: 'c',
    profile: 'work',
    title: 'Ship the release',
    text: '',
    status: 'open',
    at: null,
    updated_at: 3,
    deleted: 0,
  },
] as unknown as ItemRow[];
const meetings = [{ id: 'm', profile: 'work', title: 'Vet visit', starts_at: 1, deleted: 0 }];
const view = { list: 'tasks', query: '' };

vi.mock('./data', () => ({
  ...data,
  useAssistantData: () => ({ items: rows, facts: [], pages: [], jobs: [], meetings }),
  useCodex: () => ({ meetings }),
  useAssistantStore: () => ({}),
}));
vi.mock('./meetings/list/useTranscriptHits', () => ({ useTranscriptHits: () => new Map() }));
const realView = await import('./view');
vi.mock('./view', () => ({
  ...realView,
  useView: () => ({ filter: 'all', list: view.list }),
  takeSearchQuery: () => view.query,
}));

const { HEAD_CLOSED, HeadLayer, headSearch } = await import('./HeadSearch');
const { CodexHead } = await import('./CodexHead');
const { Search } = await import('./Search');

const layer = (query: string) =>
  renderToStaticMarkup(
    <HeadLayer state={{ query, open: true }} send={() => {}} field={createRef()} layer={createRef()} top={0} />,
  );
const total = (html: string) => html.match(/All<span class="seg-count">(\d+)<\/span>/)?.[1];

describe('Header search', () => {
  it('opens on focus, follows the text and closes on Escape, a blank blur or a pick', () => {
    const open = headSearch(HEAD_CLOSED, { type: 'focus' });
    expect(open).toEqual({ query: '', open: true });
    expect(headSearch(open, { type: 'blur' })).toEqual(HEAD_CLOSED);
    const typed = headSearch(open, { type: 'type', query: 'vet' });
    expect(headSearch(typed, { type: 'blur' })).toEqual(typed);
    expect(headSearch(typed, { type: 'escape' })).toEqual(HEAD_CLOSED);
    expect(headSearch(typed, { type: 'pick' })).toEqual(HEAD_CLOSED);
  });

  it('shows the start state for a blank field and the Search page total for a query', () => {
    expect(layer('')).toContain('task-chips');
    view.query = 'vet';
    const page = renderToStaticMarkup(<Search onMenu={() => {}} />);
    view.query = '';
    expect(total(page)).toBe('3');
    expect(total(layer('vet'))).toBe(total(page));
  });

  it('puts the field in a header without its own search, but not on the Search page', () => {
    const head = (search?: string) =>
      renderToStaticMarkup(<CodexHead title="Tasks" onMenu={() => {}} search={search} />);
    expect(head()).toContain('aria-label="Search everything"');
    expect(head('field')).not.toContain('Search everything');
    view.list = 'search';
    expect(head()).not.toContain('Search everything');
    view.list = 'tasks';
  });

  it('renders the Search page through the shared panel', () => {
    view.list = 'search';
    const page = renderToStaticMarkup(<Search onMenu={() => {}} />);
    expect(page).toContain('placeholder="Search tasks, meetings, transcripts, wiki and jobs"');
    expect(page).toContain('sr-panel');
    expect(page).toContain('task-chips');
    expect(page).not.toContain('Search everything');
    view.list = 'tasks';
  });
});
