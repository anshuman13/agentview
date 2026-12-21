import { each } from '../testEach';
import { expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseRecent, rememberOpen, rememberQuery } from './searchRecent';

const fx = JSON.parse(readFileSync(new URL('../fixtures/search-recent.json', import.meta.url), 'utf8'));

each('rememberQuery', fx.query, (c) => expect(rememberQuery(c.list, c.value)).toEqual(c.out));
each('rememberOpen', fx.open, (c) => expect(rememberOpen(c.list, c.value)).toEqual(c.out));
each('parseRecent', fx.parse, (c) => expect(parseRecent(c.json)).toEqual(c.out));
