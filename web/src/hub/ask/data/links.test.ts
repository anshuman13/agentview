import { beforeEach, describe, expect, it, vi } from 'bun:test';

const api = { fetchJson: vi.fn() };
vi.mock('../../../app/api', () => ({ apiUrl: (p: string) => p, fetchJson: api.fetchJson }));

const { linksIn, linkTitle, resetLinkTitles } = await import('./links');

describe('linksIn', () => {
  it('finds bare and Markdown links in order, without duplicates', () => {
    expect(linksIn('see [Doc](https://a.test/x) and https://b.test/y, then https://a.test/x')).toEqual([
      'https://a.test/x',
      'https://b.test/y',
    ]);
  });

  it('drops the final parenthesis of a URL that ends in one', () => {
    expect(linksIn('https://x.com/a_(b)')).toEqual(['https://x.com/a_(b']);
  });
});

describe('linkTitle', () => {
  beforeEach(() => {
    resetLinkTitles();
    api.fetchJson.mockReset();
  });

  it('asks once per URL, even after a failure', async () => {
    api.fetchJson.mockResolvedValueOnce({ title: 'A' }).mockRejectedValueOnce(new Error('down'));
    expect(await linkTitle('https://a.test/1')).toBe('A');
    expect(await linkTitle('https://a.test/1')).toBe('A');
    expect(await linkTitle('https://a.test/2')).toBeNull();
    expect(await linkTitle('https://a.test/2')).toBeNull();
    expect(api.fetchJson).toHaveBeenCalledTimes(2);
  });

  it('runs at most 3 requests at once', async () => {
    let open = 0;
    let peak = 0;
    api.fetchJson.mockImplementation(async () => {
      peak = Math.max(peak, ++open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      return { title: 't' };
    });
    await Promise.all(Array.from({ length: 7 }, (_, i) => linkTitle(`https://a.test/${i}`)));
    expect(peak).toBe(3);
  });
});
