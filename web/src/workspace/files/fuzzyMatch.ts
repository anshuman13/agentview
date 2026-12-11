// Fuzzy file and symbol matching: a substring of the name scores highest, then letters in order.
export type Match = { score: number; hits: number[] };

function seq(path: string, lower: string, needle: string, from: number, back: boolean): Match | null {
  const hits: number[] = [];
  let at = back ? lower.length : from - 1;
  for (let k = 0; k < needle.length; k++) {
    const ch = back ? needle[needle.length - 1 - k] : needle[k];
    at = back ? (at > from ? lower.lastIndexOf(ch, at - 1) : -1) : lower.indexOf(ch, at + 1);
    if (at < from) return null;
    hits.push(at);
  }
  if (back) hits.reverse();
  let score = 0;
  hits.forEach((h, i) => {
    const boundary = h === 0 || '/._- '.includes(path[h - 1]) || (path[h] !== lower[h] && path[h - 1] === lower[h - 1]);
    score += 1 + (hits[i - 1] === h - 1 ? 2 : 0) + (boundary ? 3 : 0);
  });
  return { score, hits };
}

export function match(path: string, q: string): Match | null {
  const needle = q.toLowerCase().replace(/\s+/g, '');
  if (!needle) return { score: 0, hits: [] };
  const lower = path.toLowerCase();
  const base = lower.lastIndexOf('/') + 1;
  const len = path.length / 100;
  const range = (s: number) => Array.from(needle, (_, i) => s + i);
  let at = lower.indexOf(needle, base);
  if (at >= 0) return { score: (at === base ? 1100 : 1000) - len, hits: range(at) };
  let m = seq(path, lower, needle, base, false);
  if (m) return { score: 600 + m.score - len, hits: m.hits };
  at = lower.lastIndexOf(needle);
  if (at >= 0) return { score: 400 - len, hits: range(at) };
  m = seq(path, lower, needle, 0, true);
  return m && { score: m.score - len, hits: m.hits };
}
