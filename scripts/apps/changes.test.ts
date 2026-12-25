import { expect, test } from 'bun:test';
import { changes, timeless } from './changes';

const screen = (...lines: string[]) => lines.join('\n');

test('only what appeared, went away or changed in its place is said', () => {
  const before = screen(
    'window 1',
    '40 100 200 30 text "Asks to run ls"',
    '40 200 90 40 tap text "Allow"',
    '40 300 90 20 text "3 waiting"',
    '900 100 40 40 tap description "Close"',
  );
  const after = screen(
    'window 1',
    // Moved only.
    '40 160 200 30 text "Asks to run ls"',
    '41 300 90 20 text "2 waiting"',
    '40 400 90 20 text "Allowed"',
    '900 100 40 40 tap description "Close"',
  );
  expect(changes(before, after)).toEqual(['~ "3 waiting" -> "2 waiting"', '- "Allow"', '+ "Allowed"']);
  expect(changes(after, after)).toEqual([]);
});

test('one of two equal texts is counted', () => {
  const two = screen('1 1 9 9 text "Row"', '1 50 9 9 text "Row"');
  expect(changes(two, '1 1 9 9 text "Row"')).toEqual(['- "Row"']);
  expect(changes('', two)).toEqual(['+ "Row"', '+ "Row"']);
});

test('a dialog over a text does not change that text, and a remark of the bridge shows', () => {
  const page = screen('window 1', '40 100 90 20 text "Page"');
  const dialog = screen(page, 'window 2', '40 100 90 20 text "Delete?"', '5 5 9 9 icon "trash"');
  expect(changes(page, dialog)).toEqual(['+ "Delete?"', '+ icon "trash"']);
  expect(changes(page, `${page}\nNot read: the app is not in front.`)).toEqual([
    '+ Not read: the app is not in front.',
  ]);
  expect(changes('window 1\n1 1 9 9 text "Page"', 'window 1\nwindow 2\n1 1 9 9 text "Menu"')).toEqual([
    '- "Page"',
    '+ "Menu"',
  ]);
});

test('a running clock is no change, and any other text is', () => {
  const at = (clock: string, left: number) =>
    screen(`1 1 ${left} 9 text "Working · ${clock}"`, `${left} 1 9 9 text "Stop"`, '1 50 9 9 text "3 changes"');
  for (const [one, next] of [
    ['6m 9s', '6m 10s'],
    ['59s', '1m 0s'],
    ['0:09', '0:10'],
    ['2.4s', '3s'],
  ])
    expect(timeless(at(one, 90))).toBe(timeless(at(next, 96)));
  expect(timeless('1 1 9 9 text "3 changes"')).not.toBe(timeless('1 1 9 9 text "4 changes"'));
});
