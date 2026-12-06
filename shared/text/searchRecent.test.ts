import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseRecent, rememberOpen, rememberQuery } from './searchRecent';

const fx = JSON.parse(readFileSync(new URL('../fixtures/search-recent.json', import.meta.url), 'utf8'));

for (const c of fx.query) it(`rememberQuery: ${c.name}`, () => expect(rememberQuery(c.list, c.value)).toEqual(c.out));
for (const c of fx.open) it(`rememberOpen: ${c.name}`, () => expect(rememberOpen(c.list, c.value)).toEqual(c.out));
for (const c of fx.parse) it(`parseRecent: ${c.name}`, () => expect(parseRecent(c.json)).toEqual(c.out));
