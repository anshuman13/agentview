import { describe, expect, it } from 'bun:test';
import { treeRows } from './useFileTree';

const f = (name: string, dir = false) => ({ name, dir, hidden: false });

describe('treeRows', () => {
  it('lists a file and its test file as plain rows that never expand', () => {
    const dirs = { '': [f('agent', true)], agent: [f('resume.test.ts'), f('resume.ts')] };
    const { rows } = treeRows(dirs, new Set(['agent', 'agent/resume.ts']), false);
    expect(rows.map((r) => [r.path, r.depth, r.dir])).toEqual([
      ['agent', 0, true],
      ['agent/resume.test.ts', 1, false],
      ['agent/resume.ts', 1, false],
    ]);
    expect(rows.filter((r) => !r.dir).every((r) => !('nest' in r))).toBe(true);
  });

  it('lists a missing folder to fetch', () => {
    expect(treeRows({ '': [f('src', true)] }, new Set(['src']), false).missing).toEqual(['src']);
  });
});
