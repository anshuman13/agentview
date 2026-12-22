import { expect, test } from 'bun:test';
import { bodyOf, words } from './desktopBridge';

test('a step is split as a shell would', () => {
  expect(words('click "Fix the bug" right')).toEqual(['click', 'Fix the bug', 'right']);
  expect(words("keys 'text a b' Enter")).toEqual(['keys', 'text a b', 'Enter']);
});

test('a click takes a point or a label', () => {
  expect(bodyOf('click', ['120', '340', 'right'])).toBe('120 340 right');
  expect(bodyOf('click', ['Fix the bug', 'right'])).toBe('"Fix the bug" right');
  expect(bodyOf('click', ['Stop', 'helper'])).toBe('"Stop helper"');
  expect(bodyOf('hover', ['right'])).toBe('"right"');
  expect(bodyOf('click', ['back'])).toBe('back');
  expect(bodyOf('click', ['Back'])).toBe('"Back"');
  expect(() => bodyOf('press', [])).toThrow('unknown word press');
});
