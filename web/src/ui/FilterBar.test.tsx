import { describe, expect, it } from 'bun:test';
import { joinFilters, splitFilters } from './FilterBar';
const KEYS = ['is:open', 'due:today', 'due:overdue'];

describe('FilterBar', () => {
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
});
