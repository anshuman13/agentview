export type DiffLine = [' ' | '-' | '+', string];

export function lineDiff(a: string, b: string): DiffLine[] {
  return diffLines(a ? a.split('\n') : [], b ? b.split('\n') : []);
}

function diffLines(x: string[], y: string[]): DiffLine[] {
  const n = x.length,
    m = y.length;
  if (n * m > 250_000) return longDiff(x, y);
  const L = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0,
    j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      out.push([' ', x[i++]]);
      j++;
    } else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) out.push(['-', x[i++]]);
    else out.push(['+', y[j++]]);
  }
  return out;
}

// Each line that is there once, with its place.
function once(lines: string[]) {
  const at = new Map<string, number | null>();
  for (const [i, l] of lines.entries()) at.set(l, at.has(l) ? null : i);
  return at;
}

// The longest run of lines that are there once on both sides and in the same order, as places in `x` and `y`.
function anchors(x: string[], y: string[]): [number, number][] {
  const [inX, inY] = [once(x), once(y)];
  const pairs: [number, number][] = [];
  for (const [i, l] of x.entries()) {
    const j = inY.get(l);
    if (inX.get(l) === i && typeof j === 'number') pairs.push([i, j]);
  }
  // For each length the pair that ends the best run of it, and for each pair the one before it in its run.
  const ends: number[] = [];
  const before: number[] = [];
  for (const [k, [, j]] of pairs.entries()) {
    let [lo, hi] = [0, ends.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[ends[mid]][1] < j) lo = mid + 1;
      else hi = mid;
    }
    before.push(lo ? ends[lo - 1] : -1);
    ends[lo] = k;
  }
  const run: [number, number][] = [];
  for (let k = ends.at(-1) ?? -1; k >= 0; k = before[k]) run.push(pairs[k]);
  return run.reverse();
}

// Too long to compare every line with every other: the lines that are there once hold the two sides together, and only
// what is between them is compared. Without such a line all of it is replaced.
function longDiff(x: string[], y: string[]): DiffLine[] {
  const run = anchors(x, y);
  if (!run.length) return [...x.map((l): DiffLine => ['-', l]), ...y.map((l): DiffLine => ['+', l])];
  const out: DiffLine[] = [];
  let [i, j] = [0, 0];
  for (const [a, b] of run) {
    for (const l of diffLines(x.slice(i, a), y.slice(j, b))) out.push(l);
    out.push([' ', x[a]]);
    [i, j] = [a + 1, b + 1];
  }
  for (const l of diffLines(x.slice(i), y.slice(j))) out.push(l);
  return out;
}

export function fileDiff(original: string, content: string): DiffLine[] {
  const a = original.split('\n');
  const b = content.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const mid =
    head < a.length - tail || head < b.length - tail
      ? lineDiff(a.slice(head, a.length - tail).join('\n'), b.slice(head, b.length - tail).join('\n'))
      : [];
  return [
    ...a.slice(0, head).map((l): DiffLine => [' ', l]),
    ...mid,
    ...a.slice(a.length - tail).map((l): DiffLine => [' ', l]),
  ];
}

export function revertBlock(original: string, content: string, k: number): string {
  const out: string[] = [];
  let block = -1;
  let inBlock = false;
  for (const [mark, text] of fileDiff(original, content)) {
    if (mark === ' ') {
      inBlock = false;
      out.push(text);
      continue;
    }
    if (!inBlock) {
      block++;
      inBlock = true;
    }
    if (mark === (block === k ? '-' : '+')) out.push(text);
  }
  return out.join('\n');
}
