import { SearchQuery } from '@codemirror/search';
import type { EditorState } from '@codemirror/state';

export type FindOptions = {
  search: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
  replace: string;
};

// The find widget's query: literal text unless Regex is on; an invalid pattern reports its error and matches nothing.
export function buildQuery(o: FindOptions): { query: SearchQuery; error: string | null } {
  const query = new SearchQuery({ ...o, literal: true });
  return { query, error: regexError(o) };
}

function regexError({ search, regexp }: Pick<FindOptions, 'search' | 'regexp'>): string | null {
  if (!regexp || !search) return null;
  try {
    new RegExp(search, 'u');
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

export const queryError = (q: SearchQuery) => regexError(q);

export const MATCH_CAP = 9999;

// How many matches the query has (stopping at MATCH_CAP) and the 1-based index of the one the main selection is on,
// 0 when it is on none.
export function matchCount(state: EditorState, query: SearchQuery): { total: number; current: number } {
  if (!query.valid || regexError(query)) return { total: 0, current: 0 };
  const { from, to } = state.selection.main;
  const cursor = query.getCursor(state);
  let total = 0;
  let current = 0;
  for (let next = cursor.next(); !next.done && total < MATCH_CAP; next = cursor.next()) {
    total++;
    if (next.value.from === from && next.value.to === to) current = total;
  }
  return { total, current };
}

// The first match at or after `pos`, wrapping to the start: where typing in the find field moves the selection.
export function matchFrom(state: EditorState, query: SearchQuery, pos: number): { from: number; to: number } | null {
  if (!query.valid || regexError(query)) return null;
  let hit = query.getCursor(state, pos).next();
  if (hit.done) hit = query.getCursor(state).next();
  return hit.done ? null : { from: hit.value.from, to: hit.value.to };
}

// The match after (dir 1) or before (dir -1) the main selection, wrapping around the document.
export function stepMatch(state: EditorState, query: SearchQuery, dir: 1 | -1): { from: number; to: number } | null {
  const { from, to } = state.selection.main;
  if (dir === 1) {
    const next = matchFrom(state, query, to);
    if (next && next.from === from && next.to === to)
      return matchFrom(state, query, Math.min(to + 1, state.doc.length));
    return next;
  }
  if (!query.valid || regexError(query)) return null;
  const cursor = query.getCursor(state);
  let before: { from: number; to: number } | null = null;
  let last: { from: number; to: number } | null = null;
  for (let next = cursor.next(), n = 0; !next.done && n < MATCH_CAP; next = cursor.next(), n++) {
    last = { from: next.value.from, to: next.value.to };
    if (last.from < from) before = last;
  }
  return before ?? last;
}

// "42" or "42:7" from the Go to Line field, clamped to the document; null when it is not a line number.
export function parseGoTo(text: string, lines: number): { line: number; col: number } | null {
  const m = /^\s*:?\s*(\d+)\s*(?:[:,]\s*(\d+)\s*)?$/.exec(text);
  if (!m) return null;
  return { line: Math.min(Math.max(Number(m[1]), 1), lines), col: Math.max(Number(m[2] ?? 1), 1) };
}
