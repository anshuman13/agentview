import { each } from '../testEach';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { NAME_HUES, nameHueIndex } from './nameHue';

const fx = JSON.parse(readFileSync(new URL('../fixtures/name-hue.json', import.meta.url), 'utf8'));

describe('nameHueIndex', () => {
  it('palette size matches the fixture', () => expect(NAME_HUES.length).toBe(fx.palette));
  each('""', fx.cases, (c) => expect(nameHueIndex(c.name)).toBe(c.index));
});
