import { expect, test } from 'bun:test';
import cases from '../fixtures/long-diff.json';
import { fileDiff, revertBlock } from './lineDiff';

// A file of `lines` lines, "line 0" and on, against itself with the lines of `put` replaced, or removed for null.
for (const c of cases) {
  const old = Array.from({ length: c.lines }, (_, i) => `line ${i}`);
  const put = new Map(Object.entries(c.put));
  const next = old.map((l, i) => (put.has(`${i}`) ? put.get(`${i}`) : l)).filter((l) => typeof l === 'string');
  test(`a long file shows only its changes: ${c.name}`, () => {
    const changes = fileDiff(old.join('\n'), next.join('\n')).filter(([mark]) => mark !== ' ');
    expect(changes.map(([mark, text]) => mark + text)).toEqual(c.expected);
  });
}

test('undoing one change of a long file keeps the other', () => {
  const old = Array.from({ length: 2000 }, (_, i) => `line ${i}`);
  const kept = old.map((l, i) => (i === 1500 ? 'fifteen' : l));
  const next = kept.map((l, i) => (i === 10 ? 'ten' : l));
  expect(revertBlock(old.join('\n'), next.join('\n'), 0)).toBe(kept.join('\n'));
});
