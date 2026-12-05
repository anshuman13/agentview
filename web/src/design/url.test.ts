import { describe, expect, it } from 'bun:test';
import { designPath, designSearch, designSlug, pageLink, parseDesignQuery } from './url';

describe('design url', () => {
  it('parses known values and ignores unknown ones', () => {
    expect(parseDesignQuery('?theme=light&bare')).toEqual({ theme: 'light', bare: true });
    expect(parseDesignQuery('?theme=x')).toEqual({ theme: undefined, bare: false });
    expect(parseDesignQuery('')).toEqual({ theme: undefined, bare: false });
  });

  it('updates one part and keeps the rest', () => {
    expect(designSearch('?theme=dark&other=1', { theme: 'light' })).toBe('?theme=light&other=1');
    expect(designSearch('', {})).toBe('');
    expect(designSearch('?theme=dark', { theme: 'light' })).toBe('?theme=light');
  });

  it('reads the page slug from the path', () => {
    expect(designSlug('/design')).toBe('');
    expect(designSlug('/design/')).toBe('');
    expect(designSlug('/design/chip')).toBe('chip');
    expect(designSlug('/design/chip/')).toBe('chip');
    expect(designSlug('/design/a/b')).toBe('');
    expect(designPath('')).toBe('/design');
    expect(designPath('row')).toBe('/design/row');
  });

  it('builds a page link without bare', () => {
    expect(pageLink('http://h', '?bare&theme=dark', 'chip', 'light')).toBe('http://h/design/chip?theme=light');
  });
});
