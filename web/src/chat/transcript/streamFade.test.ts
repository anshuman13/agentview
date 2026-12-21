import { describe, expect, it } from 'bun:test';
import { fadeRanges, nextTails } from './streamFade';

describe('stream fade', () => {
  it('fades the whole first chunk of a block that appeared mid-stream, which starts at length 0', () => {
    const a = nextTails([], 0, 12, 1000);
    expect(fadeRanges(a, 12, 1000)).toEqual([{ start: 0, end: 12, delay: 0 }]);
    expect(fadeRanges(nextTails([], null, 12, 1000), 12, 1000)).toEqual([]);
  });
});
