import { expect, it } from 'bun:test';
import cases from './fixtures/shown-title.json';
import { jobName, meetingTitle, pageTitle, shownTitle } from './util';

for (const c of cases) {
  it(`shownTitle: ${c.name}`, () => {
    expect(shownTitle(c)).toBe(c.expected);
  });
}

it('meetingTitle falls back to Untitled for a null or blank title', () => {
  expect([null, '  ', ' Sync '].map((title) => meetingTitle({ title }))).toEqual(['Untitled', 'Untitled', 'Sync']);
});

it('pageTitle and jobName trim and fall back for a null or blank name', () => {
  expect([null, '', '  Roadmap '].map((title) => pageTitle({ title }))).toEqual(['Untitled', 'Untitled', 'Roadmap']);
  expect([null, ' ', ' Nightly '].map((name) => jobName({ name }))).toEqual(['Untitled job', 'Untitled job', 'Nightly']);
});
