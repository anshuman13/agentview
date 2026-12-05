import type { Theme } from '../app/theme';

export function parseDesignQuery(search: string): { theme?: Theme; bare: boolean } {
  const q = new URLSearchParams(search);
  const theme = q.get('theme');
  return {
    theme: theme === 'light' || theme === 'dark' ? theme : undefined,
    bare: q.has('bare'),
  };
}

export function designSearch(search: string, set: { theme?: Theme }): string {
  const q = new URLSearchParams(search);
  if (set.theme) q.set('theme', set.theme);
  const s = q.toString();
  return s ? `?${s}` : '';
}

// The page slug of /design/<slug>; '' for /design itself.
export const designSlug = (pathname: string) => /^\/design\/([a-z0-9-]+)\/?$/.exec(pathname)?.[1] ?? '';

export const designPath = (slug: string) => (slug ? `/design/${slug}` : '/design');

export function pageLink(origin: string, search: string, slug: string, theme: Theme): string {
  const q = new URLSearchParams(search);
  q.delete('bare');
  return `${origin}${designPath(slug)}${designSearch(`?${q}`, { theme })}`;
}
