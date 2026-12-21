import { each } from '../testEach';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { areaOf, areaVar } from './area';

const fx = JSON.parse(readFileSync(new URL('../fixtures/area.json', import.meta.url), 'utf8'));

describe('area', () => {
  each('areaOf', fx.cases, (c) => expect(areaOf(c.key)).toBe(c.area));
  it('areaVar names the area token', () => {
    expect(areaVar('wiki')).toBe('var(--c-knowledge)');
    expect(areaVar('chats')).toBeNull();
  });
});
