import { each } from '../testEach';
import { expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { snippet } from './snippet';

const fx = JSON.parse(readFileSync(new URL('../fixtures/snippet.json', import.meta.url), 'utf8'));

each('snippet', fx.cases, (c) => expect(snippet(c.words, ...c.texts)).toBe(c.out));
