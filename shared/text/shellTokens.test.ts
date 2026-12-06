import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { shellTokens } from './shellTokens';

const cases: { input: string; spans: [string, string][] }[] = JSON.parse(
  readFileSync(new URL('../fixtures/shell-tokens.json', import.meta.url), 'utf8'),
);

for (const c of cases) {
  it(JSON.stringify(c.input), () => {
    const spans = shellTokens(c.input);
    expect(spans.map((s) => [s.kind, s.text])).toEqual(c.spans);
    expect(spans.map((s) => s.text).join('')).toBe(c.input);
  });
}
