import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { CODE_LANGS } from '../../../shared/text/codeLangs';
import { highlightLines, kindOf, parserFor } from './code/codeHighlight';

type Case = { lang: string; code: string; expect: [string, string][] };
const cases: Case[] = JSON.parse(
  readFileSync(new URL('../../../shared/fixtures/code-colors.json', import.meta.url), 'utf8'),
);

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

  it('colours every language like the fixture, which Android shares', async () => {
    for (const c of cases) {
      const k = await kinds(c);
      for (const [text, kind] of c.expect) {
        const at = c.code.indexOf(text);
        expect(at).toBeGreaterThanOrEqual(0);
        expect([c.lang, text, [...new Set(k.slice(at, at + text.length))]]).toEqual([c.lang, text, [kind]]);
      }
    }
  });

  it('leaves very long text plain', async () => {
    const big = `{"a": "${'x'.repeat(150_000)}"}`;
    expect(
      highlightLines(big, (await parserFor('json'))!)
        .flat()
        .every((s) => !s.cls),
    ).toBe(true);
  });
});
