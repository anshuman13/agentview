import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'bun:test';
import { FilterBar, joinFilters, splitFilters, TokenField } from './FilterBar';
import { SegmentedControl } from './SegmentedControl';

const html = renderToStaticMarkup;
const KEYS = ['is:open', 'due:today', 'due:overdue'];

describe('SegmentedControl', () => {
  it('is a radiogroup with one tab stop on the picked option and dimmed counts', () => {
    const s = html(
      <SegmentedControl
        label="Type"
        value="tasks"
        onChange={() => {}}
        options={[
          { value: 'all', label: 'All', count: 3 },
          { value: 'tasks', label: 'Tasks' },
        ]}
      />,
    );
    expect(s).toMatch(/^<div role="radiogroup" aria-label="Type" class="seg">/);
    expect(s).toContain(
      'role="radio" aria-checked="false" tabindex="-1" class="seg-item">All<span class="seg-count">3</span>',
    );
    expect(s).toContain('role="radio" aria-checked="true" tabindex="0" class="seg-item">Tasks</button>');
  });
});

describe('FilterBar', () => {
  it('puts the type and the chips in one row, with a check only on chips that are on', () => {
    const s = html(
      <FilterBar
        type={{ label: 'Type', value: 'all', onChange: () => {}, options: [{ value: 'all', label: 'All' }] }}
        filters={[
          { key: 'due:today', label: 'Due today' },
          { key: 'due:overdue', label: 'Overdue' },
        ]}
        on={['due:today']}
      />,
    );
    expect(s).toMatch(
      /^<div class="fb"><div role="radiogroup"[^]*<\/div><div class="fb-chips" role="group" aria-label="Filters">/,
    );
    expect(s).toContain(
      'class="fb-chip on" aria-pressed="true"><i aria-hidden="true" class="codicon codicon-check icon small"></i>Due today</button>',
    );
    expect(s).toContain('class="fb-chip" aria-pressed="false">Overdue</button>');
  });

  it('splits a query into filter tokens and text and joins it back', () => {
    expect(splitFilters('invoice due:today Is:Open', KEYS)).toEqual({ on: ['due:today', 'is:open'], text: 'invoice' });
    expect(splitFilters('due:today invoice ', KEYS)).toEqual({ on: ['due:today'], text: 'invoice ' });
    expect(splitFilters('invoice due:today ', KEYS).text).toBe('invoice');
    expect(splitFilters('due:today due:today', KEYS)).toEqual({ on: ['due:today'], text: '' });
    expect(splitFilters('is:opened vet', KEYS)).toEqual({ on: [], text: 'is:opened vet' });
    expect(joinFilters(['due:today'], 'invoice ')).toBe('due:today invoice ');
    expect(joinFilters([], '')).toBe('');
    const { on, text } = splitFilters('a due:today b', KEYS);
    expect(splitFilters(joinFilters(on, text), KEYS)).toEqual({ on, text });
  });

  it('shows active filters as removable tokens in the search field, never as query words', () => {
    const s = html(
      <TokenField
        tokens={[{ key: 'due:today', label: 'Due today' }]}
        onRemove={() => {}}
        value="invoice"
        aria-label="Search"
        onChange={() => {}}
      />,
    );
    expect(s).toContain(
      '<span class="tf-token">Due today<button type="button" tabindex="-1" aria-label="Remove Due today">',
    );
    expect(s).toContain('<input aria-label="Search" class="tf-input" value="invoice"/></label>');
    expect(s).not.toContain('due:today');
  });
});
