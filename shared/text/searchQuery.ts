import type { SearchOptions } from '../protocol.js';

// The files search as a JS RegExp (global), or the pattern error when Regex is on and the pattern is invalid.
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

// Replace All's new text for one file; $1 and $& work in the replacement only when Regex is on.
export const replaceIn = (text: string, re: RegExp, by: string, regex?: boolean) =>
  regex ? text.replace(re, by) : text.replace(re, () => by);
