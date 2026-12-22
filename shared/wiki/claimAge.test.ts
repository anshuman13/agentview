import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'bun:test';
import { each } from '../testEach';
import { isOld } from './claimAge.js';

const cases = JSON.parse(readFileSync(path.join(__dirname, '..', 'fixtures', 'claim-age.json'), 'utf8'));

each('isOld', cases, (c) => expect(isOld(c, c.now)).toBe(c.expected));
