import { describe, expect, it } from 'bun:test';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SearchEverything, slashSearch, TaskChips } from './TaskSearch';
import { searchRun, takeSearchQuery } from '../view';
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

  it('hands the query to the Search page', () => {
    stubGlobal('document', { documentElement: { dataset: {} } });
    const run = searchRun();
    (SearchEverything({ query: ' invoice ' }) as ReactElement<{ onClick: () => void }>).props.onClick();
    expect(searchRun()).toBe(run + 1);
    expect(takeSearchQuery()).toBe('invoice');
    unstubAllGlobals();
  });
});
