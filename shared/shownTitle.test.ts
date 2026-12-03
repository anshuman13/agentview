import { expect, it } from 'bun:test';
import cases from './fixtures/shown-title.json';
import { shownTitle } from './util';

for (const c of cases) {
  it(`shownTitle: ${c.name}`, () => {
    expect(shownTitle(c)).toBe(c.expected);
  });
}
