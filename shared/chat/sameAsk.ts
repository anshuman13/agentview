const STOP = new Set([
  'the',
  'and',
  'for',
  'you',
  'your',
  'with',
  'about',
  'from',
  'this',
  'that',
  'into',
  'our',
  'are',
  'can',
  'will',
  'not',
  'all',
  'her',
  'his',
  'him',
  'them',
  'they',
  'its',
]);
export const words = (s: string) =>
  new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !STOP.has(w)));
// Two titles for the same thing: at least two words in common, and most words of the shorter one are in the other.
export function sameAsk(a: string, b: string) {
  const x = words(a),
    y = words(b);
  if (!x.size || !y.size) return false;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n >= 2 && n / Math.min(x.size, y.size) >= 0.6;
}
