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

// $1 to $99 in a replacement: two digits when that group exists, else one digit and the second kept as text.
function groupRef(m: RegExpExecArray, digits: string, all: string) {
  const n = Number(digits);
  if (n >= 1 && n < m.length) return m[n] ?? '';
  const one = Number(digits[0]);
  if (digits.length === 2 && one >= 1 && one < m.length) return (m[one] ?? '') + digits[1];
  return all;
}

// One match's replacement: with regex on, $$, $&, $`, $', $1 to $99 and $<name> expanded like String.replace does.
function replacementOf(m: RegExpExecArray, text: string, by: string, regex: boolean | undefined) {
  if (!regex) return by;
  const fixed: Record<string, () => string> = {
    $: () => '$',
    '&': () => m[0],
    '`': () => text.slice(0, m.index),
    "'": () => text.slice(m.index + m[0].length),
  };
  return by.replace(/\$(\$|&|`|'|(\d\d?)|<([^>]*)>)/g, (all, t: string, digits?: string, name?: string) => {
    if (digits) return groupRef(m, digits, all);
    if (name !== undefined) return m.groups ? (m.groups[name] ?? '') : all;
    return fixed[t]();
  });
}

// The text with only the match starting at offset at replaced.
export function replaceAt(text: string, re: RegExp, by: string, regex: boolean | undefined, at: number) {
  for (const m of text.matchAll(re)) {
    if (m.index !== at || !m[0]) continue;
    return text.slice(0, at) + replacementOf(m, text, by, regex) + text.slice(at + m[0].length);
  }
  return text;
}

// The text with every match on the given 1-based lines replaced, others left as they are.
export function replaceLines(
  text: string,
  re: RegExp,
  by: string,
  regex: boolean | undefined,
  lines: Iterable<number>,
) {
  const keep = new Set(lines);
  let out = '';
  let from = 0;
  let line = 1;
  let nl = text.indexOf('\n');
  for (const m of text.matchAll(re)) {
    if (!m[0]) continue;
    while (nl !== -1 && nl < m.index) {
      line++;
      nl = text.indexOf('\n', nl + 1);
    }
    if (!keep.has(line)) continue;
    out += text.slice(from, m.index) + replacementOf(m, text, by, regex);
    from = m.index + m[0].length;
  }
  return out + text.slice(from);
}
