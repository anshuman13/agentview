import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { snippet } from './snippet';
import { hitSnippet } from '../tasks/taskSearch';

const fx = JSON.parse(readFileSync(new URL('../fixtures/snippet.json', import.meta.url), 'utf8'));

for (const c of fx.cases) it(`snippet: ${c.name}`, () => expect(snippet(c.words, ...c.texts)).toBe(c.out));
for (const c of fx.titled)
  it(`hitSnippet: ${c.name}`, () => expect(hitSnippet(c.title, c.words, ...c.texts)).toBe(c.out));
