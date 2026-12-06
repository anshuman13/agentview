export { matcher, queryWords } from '../../../../../shared/text/match';

const haystacks = new WeakMap<object, Map<string, string>>();

// Like matcher, but lowercases each row's text once per row object and field set.
export const rowMatcher =
  <R extends object>(words: string[], fields: string, texts: (r: R) => (string | null | undefined)[]) =>
  (r: R) => {
    if (!words.length) return false;
    let byFields = haystacks.get(r);
    if (!byFields) haystacks.set(r, (byFields = new Map()));
    let hay = byFields.get(fields);
    if (hay === undefined) byFields.set(fields, (hay = texts(r).join(' ').toLowerCase()));
    return words.every((w) => hay.includes(w));
  };
