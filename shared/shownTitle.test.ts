import { expect, it } from 'bun:test';
import cases from './fixtures/shown-title.json';
import { meetingTitle, shownTitle } from './util';

for (const c of cases) {
  it(`shownTitle: ${c.name}`, () => {
    expect(shownTitle(c)).toBe(c.expected);
  });
}

it('meetingTitle falls back to Untitled for a null or blank title', () => {
  expect([null, '  ', ' Sync '].map((title) => meetingTitle({ title }))).toEqual(['Untitled', 'Untitled', 'Sync']);
});
