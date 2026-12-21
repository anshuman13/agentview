import { describe, expect, test } from 'bun:test';
import type { GitFile } from '../../../../shared/protocol';
import { clickPick, discardAsk } from './changesLogic';

const file = (path: string, status = 'M', staged = false) => ({ path, status, staged }) as GitFile;
const list = [file('a'), file('b'), file('c'), file('d')];

describe('clickPick', () => {
  test('shift picks the range from the anchor in either direction', () => {
    expect(
      clickPick({ picked: new Set(), anchor: 'w:d' }, list, list[1], { shift: true, toggle: false }, null),
    ).toEqual({
      picked: new Set(['w:b', 'w:c', 'w:d']),
      anchor: 'w:d',
      open: false,
    });
  });
});

test('discardAsk names one file and warns when untracked files are deleted', () => {
  expect(discardAsk([file('a')])).toMatchObject({
    title: 'Discard changes in a?',
    action: 'Discard',
  });
  expect(discardAsk([file('a'), file('n', '?')])).toMatchObject({
    title: 'Discard changes in 2 files?',
    action: 'Discard and Delete',
  });
});
