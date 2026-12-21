import { describe, expect, test } from 'bun:test';
import { EMPTY_NAV, moveNav, NAV_CAP, pushNav } from './navHistory';

const at = (path: string, line: number) => ({ path, line, col: 0 });

describe('navigation history', () => {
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
