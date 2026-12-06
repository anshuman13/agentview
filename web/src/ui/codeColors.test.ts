import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { CODE_LANGS } from '../../../shared/text/codeLangs';
import { diffLines, highlightLines, kindOf, parserFor } from './code/codeHighlight';

type Case = { lang: string; code: string; expect: [string, string][] };
const cases: Case[] = JSON.parse(
  readFileSync(new URL('../../../shared/fixtures/code-colors.json', import.meta.url), 'utf8'),
);

// The kind of every character of code, or null where it is plain.
async function kinds(c: Case): Promise<(string | null)[]> {
  const p = await parserFor(c.lang);
  expect(p).not.toBeNull();
  return highlightLines(c.code, p!).flatMap((l, n) => [
    ...(n ? [null] : []),
    ...l.flatMap((s) => [...s.text].map(() => kindOf(s.cls))),
  ]);
}

describe('code colors match the shared fixture', () => {
  it('has a sample for every language', () => expect(cases.map((c) => c.lang).sort()).toEqual([...CODE_LANGS].sort()));

  for (const c of cases)
    it(c.lang, async () => {
      const k = await kinds(c);
      for (const [text, kind] of c.expect) {
        const at = c.code.indexOf(text);
        expect(at).toBeGreaterThanOrEqual(0);
        expect([text, [...new Set(k.slice(at, at + text.length))]]).toEqual([text, [kind]]);
      }
    });
});

describe('limits and diffs', () => {
  it('leaves very long text plain', async () => {
    const big = `{"a": "${'x'.repeat(150_000)}"}`;
    expect(
      highlightLines(big, (await parserFor('json'))!)
        .flat()
        .every((s) => !s.cls),
    ).toBe(true);
  });

  it('colours diff lines by kind', () => {
    const k = diffLines('@@ -1 +1 @@\n keep\n-old\n+new').map((l) => l.map((s) => kindOf(s.cls)));
    expect(k).toEqual([['comment'], [null], ['property'], ['string']]);
  });
});
