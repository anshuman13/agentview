import { SearchQuery } from '@codemirror/search';
import { type ChangeSpec, type EditorState, StateEffect, StateField } from '@codemirror/state';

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

type Range = { from: number; to: number };
type Hit = Range & { match?: RegExpExecArray };

// Find in Selection: the range it was turned on with, following edits; matches and Replace All stay inside it.
export const setFindScope = StateEffect.define<Range | null>();
export const findScope = StateField.define<Range | null>({
  create: () => null,
  update(value, tr) {
    if (value && tr.docChanged) value = { from: tr.changes.mapPos(value.from, 1), to: tr.changes.mapPos(value.to, -1) };
    for (const e of tr.effects) if (e.is(setFindScope)) value = e.value;
    return value;
  },
});

// The query's matches from `from` on, inside the Find in Selection range when it is on.
export function* hits(state: EditorState, query: SearchQuery, from = 0): Generator<Hit> {
  if (!query.valid || regexError(query)) return;
  const scope = state.field(findScope, false);
  const cursor = query.getCursor(state, scope ? Math.max(from, scope.from) : from, scope?.to);
  for (let next = cursor.next(); !next.done; next = cursor.next()) yield next.value as Hit;
}

// How many matches the query has (stopping at MATCH_CAP) and the 1-based index of the one the main selection is on,
// 0 when it is on none.
export function matchCount(state: EditorState, query: SearchQuery): { total: number; current: number } {
  const { from, to } = state.selection.main;
  let total = 0;
  let current = 0;
  for (const hit of hits(state, query)) {
    total++;
    if (hit.from === from && hit.to === to) current = total;
    if (total >= MATCH_CAP) break;
  }
  return { total, current };
}

const range = (hit: Hit | undefined): Range | null => (hit ? { from: hit.from, to: hit.to } : null);

// The first match at or after `pos`, wrapping to the start: where typing in the find field moves the selection.
export function matchFrom(state: EditorState, query: SearchQuery, pos: number): Range | null {
  return range(hits(state, query, pos).next().value || hits(state, query).next().value || undefined);
}

// The match after (dir 1) or before (dir -1) the main selection, wrapping around the document.
export function stepMatch(state: EditorState, query: SearchQuery, dir: 1 | -1): Range | null {
  const { from, to } = state.selection.main;
  if (dir === 1) {
    const next = matchFrom(state, query, to);
    if (next && next.from === from && next.to === to)
      return matchFrom(state, query, Math.min(to + 1, state.doc.length));
    return next;
  }
  let before: Range | null = null;
  let last: Range | null = null;
  let n = 0;
  for (const hit of hits(state, query)) {
    last = range(hit);
    if (hit.from < from) before = last;
    if (++n >= MATCH_CAP) break;
  }
  return before ?? last;
}

// Preserve Case: the replacement takes the matched text's case (lower, UPPER or Capitalized).
export function preserveCase(matched: string, text: string): string {
  if (matched.toUpperCase() === matched.toLowerCase()) return text;
  if (matched === matched.toUpperCase()) return text.toUpperCase();
  if (matched === matched.toLowerCase()) return text.toLowerCase();
  if (matched[0] === matched[0]?.toUpperCase()) return text.charAt(0).toUpperCase() + text.slice(1);
  return text;
}

// The text that replaces one match: $& and $1 refer to the regex match; Preserve Case applies last.
function replacement(state: EditorState, query: SearchQuery, hit: Hit, keepCase: boolean): string {
  const match = hit.match;
  const text = match
    ? query.replace.replace(/\$([$&]|\d+)/g, (m, i: string) => {
        if (i === '&') return match[0];
        if (i === '$') return '$';
        for (let l = i.length; l > 0; l--) {
          const n = Number(i.slice(0, l));
          if (n > 0 && n < match.length) return (match[n] ?? '') + i.slice(l);
        }
        return m;
      })
    : query.replace;
  return keepCase ? preserveCase(state.sliceDoc(hit.from, hit.to), text) : text;
}

// Replace All's changes: every match, inside the Find in Selection range when it is on.
export function replaceAllChanges(state: EditorState, query: SearchQuery, keepCase: boolean): ChangeSpec[] {
  return [...hits(state, query)].map((hit) => ({
    from: hit.from,
    to: hit.to,
    insert: replacement(state, query, hit, keepCase),
  }));
}

// Replace's change: the match the main selection is on, or null when it is on none.
export function replaceOneChange(state: EditorState, query: SearchQuery, keepCase: boolean) {
  const { from, to } = state.selection.main;
  for (const hit of hits(state, query, from)) {
    if (hit.from > from) break;
    if (hit.to === to) return { from, to, insert: replacement(state, query, hit, keepCase) };
  }
  return null;
}

// The last 20 find (or replace) queries, oldest first, without repeats.
export function remember(list: string[], text: string): string[] {
  if (!text) return list;
  return [...list.filter((t) => t !== text), text].slice(-20);
}

// "42" or "42:7" from the Go to Line field, clamped to the document; null when it is not a line number.
export function parseGoTo(text: string, lines: number): { line: number; col: number } | null {
  const m = /^\s*:?\s*(\d+)\s*(?:[:,]\s*(\d+)\s*)?$/.exec(text);
  if (!m) return null;
  return { line: Math.min(Math.max(Number(m[1]), 1), lines), col: Math.max(Number(m[2] ?? 1), 1) };
}
