import { expect, it } from 'bun:test';
import cases from './fixtures/shown-title.json';
import { chatName, goalTitle, replyTo, jobName, meetingTitle, pageTitle, pinText, shownTitle } from './util';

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
  expect([null, ' ', ' Nightly '].map((name) => jobName({ name }))).toEqual([
    'Untitled job',
    'Untitled job',
    'Nightly',
  ]);
});

it('goalTitle trims and falls back to Untitled for a null or blank title', () => {
  expect([null, ' ', ' Ship v2 '].map((title) => goalTitle({ title }))).toEqual(['Untitled', 'Untitled', 'Ship v2']);
});

it('pinText uses the trimmed text, else the trimmed title, else Untitled', () => {
  expect(
    [
      { text: '  ', title: ' Budget ' },
      { text: null, title: ' ' },
      { text: ' Ship it ', title: 'x' },
    ].map(pinText),
  ).toEqual(['Budget', 'Untitled', 'Ship it']);
});

it('replyTo uses the trimmed people, else Gmail or Slack', () => {
  expect(
    [
      { people: ' Ana ', source: 'slack' },
      { people: '  ', source: 'gmail' },
      { people: null, source: 'slack' },
    ].map(replyTo),
  ).toEqual(['Ana', 'Gmail', 'Slack']);
});

it('chatName uses the trimmed name, else DM', () => {
  expect([{ name: null }, { name: '  ' }, { name: ' Ana ' }].map(chatName)).toEqual(['DM', 'DM', 'Ana']);
});
