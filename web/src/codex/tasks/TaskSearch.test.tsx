import { describe, expect, it } from 'bun:test';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { blankQueries, queryTitle, RecentQueries, rememberFound, SearchEverything, slashSearch, TaskChips } from './TaskSearch';
import { searchRun, takeSearchQuery } from '../view';
import { clearQueries, loadRecent, RECENT } from '../data/ask/recent';
import type { ItemRow } from '../data/sync';
import { stubGlobal, unstubAllGlobals } from '../../../../testing';

const WEEK = 7 * 86400_000;
const row = (id: string, profile: string, status: string, extra: Partial<ItemRow> = {}) => ({ id, profile, title: `Pay invoice ${id}`, text: '', status, at: null, updated_at: 1, deleted: 0, ...extra }) as unknown as ItemRow;

describe('Tasks / search', () => {
  it('finds notes and tasks done last week of the shown profile', () => {
    const items = [
      row('open', 'work', 'open'),
      row('note', 'work', 'note'),
      row('done', 'work', 'done', { updated_at: Date.now() - WEEK }),
      row('gone', 'work', 'open', { deleted: 1 } as Partial<ItemRow>),
      row('home', 'personal', 'open'),
    ];
    expect(slashSearch(items, 'work', 'invoice').map((r) => r.id)).toEqual(['open', 'note', 'done']);
    expect(slashSearch(items, 'all', 'invoice').map((r) => r.id)).toContain('home');
  });

  it('puts due:today in the field when Due today is tapped, and the chip is on', () => {
    let query = 'invoice';
    const chip = (q: string, label: string) => (TaskChips({ query: q, onChange: (next) => (query = next) }) as ReactElement<{ children: ReactElement<{ on: boolean; children: string; onClick: () => void }>[] }>).props.children.find((c) => c.props.children === label)!;
    expect(chip(query, 'Due today').props.on).toBe(false);
    chip(query, 'Due today').props.onClick();
    expect(query).toBe('invoice due:today');
    expect(chip(query, 'Due today').props.on).toBe(true);
    expect(renderToStaticMarkup(<TaskChips query={query} onChange={() => {}} />)).toContain('aria-pressed="true"');
  });

  it('hands the query to the Search page on the phone', () => {
    stubGlobal('document', { documentElement: { dataset: {} } });
    stubGlobal('innerWidth', 390);
    const run = searchRun();
    (SearchEverything({ query: ' invoice ' }) as ReactElement<{ onClick: () => void }>).props.onClick();
    expect(searchRun()).toBe(run + 1);
    expect(takeSearchQuery()).toBe('invoice');
    unstubAllGlobals();
  });
});

describe('Tasks / search recents', () => {
  it('remembers the query and the opened task in the Search page recents, chip-only queries too', () => {
    const data = new Map<string, string>();
    stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    try {
      rememberFound('invoice ', row('t1', 'work', 'open'));
      rememberFound('is:overdue', row('t2', 'personal', 'open'));
      expect(JSON.parse(data.get('codex:search:recent')!)).toEqual({ queries: ['is:overdue', 'invoice'], opened: ['task:personal:t2', 'task:work:t1'] });
    } finally {
      unstubAllGlobals();
    }
  });
});

describe('Tasks / search blank field', () => {
  it('lists up to 5 stored queries in a blank field, none with text or in pick mode', () => {
    const qs = ['a', 'is:overdue', 'c', 'd', 'e', 'f'];
    expect(blankQueries(qs, ' ', false)).toEqual(['a', 'is:overdue', 'c', 'd', 'e']);
    expect(blankQueries(qs, 'inv', false)).toEqual([]);
    expect(blankQueries(qs, '', true)).toEqual([]);
    expect(blankQueries([], '', false)).toEqual([]);
    expect(renderToStaticMarkup(<>{queryTitle('pay is:overdue')}</>)).toBe('pay <span class="sr-tok">is:overdue</span>');
  });

  it('Clear empties the stored queries and keeps the opened hits', () => {
    const data = new Map([[RECENT, JSON.stringify({ queries: ['ship', 'pay'], opened: ['task:work:t1'] })]]);
    stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    try {
      expect(renderToStaticMarkup(<RecentQueries query="" picking={false} onQuery={() => {}} />)).toContain('>Clear</button>');
      clearQueries();
      expect(loadRecent()).toEqual({ queries: [], opened: ['task:work:t1'] });
      expect(renderToStaticMarkup(<RecentQueries query="" picking={false} onQuery={() => {}} />)).toBe('');
    } finally { unstubAllGlobals(); }
  });
});
