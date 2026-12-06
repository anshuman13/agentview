import { expect, it } from 'bun:test';
import { compareBaseline } from './lintBaseline.js';

// A count that fell must come down in the baseline, or the freed slack lets a new finding of that rule in later.
it('reports counts above the baseline and baseline entries that can shrink', () => {
  const baseline = { 'style/a x.ts': 2, 'style/b y.ts': 1, 'style/c z.ts': 1 };
  const counts = { 'style/a x.ts': 1, 'style/b y.ts': 2, 'style/c z.ts': 1 };
  expect(compareBaseline(counts, baseline)).toEqual({
    worse: [['style/b y.ts', 2]],
    shrink: [['style/a x.ts', 1]],
  });
  expect(compareBaseline({}, { 'style/a x.ts': 1 }).shrink).toEqual([['style/a x.ts', 0]]);
});
