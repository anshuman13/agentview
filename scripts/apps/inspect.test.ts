import { expect, test } from 'bun:test';
import { listed } from './inspect';

test('the problems come first and shortened text apart', () => {
  const said = `cut 10 20 110 13 "Fix the login bug" right
outside 380 20 30 13 "Save" right
shortened 10 20 70 13 "Fix the lo…"`;
  expect(listed('mac', said)).toBe(`mac: 2 problems
  cut 10 20 110 13 "Fix the login bug" right
  outside 380 20 30 13 "Save" right
mac: 1 shortened text, fine where meant
  10 20 70 13 "Fix the lo…"`);
});

test('an app without problems says so in one line', () => {
  expect(listed('phone', '')).toBe('phone: no problems');
});
