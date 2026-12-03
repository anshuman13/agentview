import { describe, expect, it } from 'bun:test';
import type { ReactElement } from 'react';
import { SearchEverything, slashSearch } from './TaskSearch';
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

  it('hands the query to the Search page', () => {
    stubGlobal('document', { documentElement: { dataset: {} } });
    const run = searchRun();
    (SearchEverything({ query: ' invoice ' }) as ReactElement<{ onClick: () => void }>).props.onClick();
    expect(searchRun()).toBe(run + 1);
    expect(takeSearchQuery()).toBe('invoice');
    unstubAllGlobals();
  });
});
