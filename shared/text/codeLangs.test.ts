import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { codeLang } from './codeLangs';

const cases: [string, string | null][] = JSON.parse(
  readFileSync(new URL('../fixtures/code-langs.json', import.meta.url), 'utf8'),
);

it('maps fence tags and file names to language ids', () => {
  for (const [input, id] of cases) expect([input, codeLang(input)]).toEqual([input, id]);
});
