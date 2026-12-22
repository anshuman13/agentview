import type { SearchOptions } from '../protocol.js';

export function searchRegex(q: string, o: SearchOptions): RegExp | { error: string } {
  const body = o.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const source = o.wholeWord ? `\\b(?:${body})\\b` : body;
  try {
    return new RegExp(source, o.caseSensitive ? 'gu' : 'giu');
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// [from, to] of each non-empty match in text.
export function matchRanges(text: string, re: RegExp): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(re)) if (m[0]) out.push([m.index, m.index + m[0].length]);
  return out;
}
