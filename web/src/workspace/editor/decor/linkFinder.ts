export type Found = { from: number; to: number; target: string };

const URL_RE = /\bhttps?:\/\/[^\s'"`<>]+/g;
const count = (s: string, c: string) => s.split(c).length - 1;

const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

// The URL without trailing punctuation or an unbalanced closing bracket.
function trimUrl(url: string): string {
  for (;;) {
    const last = url.at(-1) ?? '';
    const open = CLOSERS[last];
    const drop = '.,;:!?*'.includes(last) || (open !== undefined && count(url, open) < count(url, last));
    if (!last || !drop) return url;
    url = url.slice(0, -1);
  }
}

// The http(s) URLs in a piece of text.
export function findUrls(text: string, offset = 0): Found[] {
  const out: Found[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    if (/^https?:\/\/[^/]/.test(url))
      out.push({ from: offset + m.index, to: offset + m.index + url.length, target: url });
  }
  return out;
}

// The relative path in a string literal (quotes included), as its range inside the quotes.
export function findPath(literal: string, offset = 0): Found | null {
  const m = /^(['"`])(\.\.?\/[^\s'"`$]*)\1$/.exec(literal);
  return m ? { from: offset + 1, to: offset + 1 + m[2].length, target: m[2] } : null;
}

// A path relative to the file `from` as a repo path; null when it leaves the repo.
export function resolvePath(from: string, rel: string): string | null {
  const parts = from.split('/').slice(0, -1);
  for (const seg of rel.split(/[?#]/)[0].split('/')) {
    if (seg === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}
