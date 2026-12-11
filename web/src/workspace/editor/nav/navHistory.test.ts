import { describe, expect, test } from 'bun:test';
import { EMPTY_NAV, moveNav, NAV_CAP, navBack, navForward, pushNav } from './navHistory';

const at = (path: string, line: number) => ({ path, line, col: 0 });

describe('navigation history', () => {
  test('back returns the pushed locations newest first, forward replays them', () => {
    const h = pushNav(pushNav(EMPTY_NAV, at('a.ts', 1)), at('b.ts', 5));
    const b1 = navBack(h, at('c.ts', 9));
    expect(b1?.to).toEqual(at('b.ts', 5));
    const b2 = b1 && navBack(b1.h, b1.to);
    expect(b2?.to).toEqual(at('a.ts', 1));
    expect(b2 && navBack(b2.h, b2.to)).toBeNull();
    const f1 = b2 && navForward(b2.h, b2.to);
    expect(f1?.to).toEqual(at('b.ts', 5));
    expect(f1 && navForward(f1.h, f1.to)?.to).toEqual(at('c.ts', 9));
  });

  test('a new location after going back drops the forward list', () => {
    const h = pushNav(pushNav(EMPTY_NAV, at('a.ts', 1)), at('b.ts', 5));
    const back = navBack(h, at('c.ts', 9));
    const branched = back && pushNav(back.h, at('d.ts', 3));
    expect(branched?.forward).toEqual([]);
    expect(branched && navForward(branched, null)).toBeNull();
  });

  test('the same line twice is one entry, and the list keeps the newest 50', () => {
    expect(pushNav(pushNav(EMPTY_NAV, at('a.ts', 1)), at('a.ts', 1)).back).toHaveLength(1);
    let h = EMPTY_NAV;
    for (let i = 1; i <= NAV_CAP + 5; i++) h = pushNav(h, at('a.ts', i));
    expect(h.back).toHaveLength(NAV_CAP);
    expect(h.back[0]).toEqual(at('a.ts', 6));
  });

  test('entries follow a renamed file or folder', () => {
    const h = moveNav(pushNav(pushNav(EMPTY_NAV, at('src/a.ts', 1)), at('b.ts', 2)), 'src', 'lib');
    expect(h.back.map((l) => l.path)).toEqual(['lib/a.ts', 'b.ts']);
  });
});
