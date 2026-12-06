import { describe, expect, it } from 'bun:test';
import { nestOf } from './useFileTree';

const f = (name: string, dir = false) => ({ name, dir, hidden: false });

describe('nestOf', () => {
  it('folds test and spec files under their source file', () => {
    const m = nestOf([
      f('build.ts'),
      f('build.test.ts'),
      f('a.spec.tsx'),
      f('a.tsx'),
      f('lone.test.ts'),
      f('x.test.ts', true),
      f('x.ts'),
    ]);
    expect([...m]).toEqual([
      ['build.test.ts', 'build.ts'],
      ['a.spec.tsx', 'a.tsx'],
    ]);
  });
});
