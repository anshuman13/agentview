import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'bun:test';
import { each } from '../testEach';
import { neverStore } from './neverStore.js';

const cases = JSON.parse(readFileSync(path.join(__dirname, '..', 'fixtures', 'never-store.json'), 'utf8'));

each('neverStore', cases, (c) => expect(neverStore(c.text)).toBe(c.expected));
