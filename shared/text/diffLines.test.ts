import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { diffKinds, isUnifiedDiff } from './diffLines';

const cases: { text: string; diff: boolean; kinds: string[] }[] = JSON.parse(
  readFileSync(new URL('../fixtures/diff-lines.json', import.meta.url), 'utf8'),
);

for (const c of cases) {
  it(JSON.stringify(c.text.slice(0, 30)), () => {
    expect(isUnifiedDiff(c.text)).toBe(c.diff);
    expect<unknown>(diffKinds(c.text)).toEqual(c.kinds);
  });
}
