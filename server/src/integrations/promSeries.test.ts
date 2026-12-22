import { describe, expect, it } from 'bun:test';
import { seriesPoints } from './promSeries.js';

describe('seriesPoints', () => {
  it('reads millisecond timestamps and drops NaN', () => {
    expect(
      seriesPoints([
        {
          values: [
            [1700000000000, '1'],
            [1700000300, 'NaN'],
            [1700000600, '3'],
          ],
        },
      ]),
    ).toEqual([
      [1700000000, 1],
      [1700000600, 3],
    ]);
  });
});
