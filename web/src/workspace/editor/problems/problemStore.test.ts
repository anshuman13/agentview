import { expect, test } from 'bun:test';
import { groupProblems, nextProblem, type Problem } from './problemStore';

const p = (path: string, line: number, severity: Problem['severity'] = 'error', message = 'm'): Problem => ({
  path,
  line,
  col: 1,
  endLine: line,
  endCol: 2,
  severity,
  message,
  source: 'ts(1)',
});

const byFile = new Map([
  ['b.ts', [p('b.ts', 9, 'warning', 'unused'), p('b.ts', 2)]],
  ['a.ts', [p('a.ts', 5)]],
  ['c.ts', []],
]);

test('groups by file in path order with problems by line and counts, dropping empty files', () => {
  const groups = groupProblems(byFile);
  expect(groups.map((g) => [g.path, g.problems.map((x) => x.line), g.errors, g.warnings])).toEqual([
    ['a.ts', [5], 1, 0],
    ['b.ts', [2, 9], 1, 1],
  ]);
});

test('filters by text and severity', () => {
  expect(groupProblems(byFile, { text: 'UNUSED', severities: ['error', 'warning'] }).map((g) => g.path)).toEqual([
    'b.ts',
  ]);
  expect(groupProblems(byFile, { text: '', severities: ['warning'] })[0].problems.map((x) => x.line)).toEqual([9]);
});

test('next problem moves on into the next file and wraps; previous goes back', () => {
  const groups = groupProblems(byFile);
  const at = (path: string, line: number) => ({ path, line, col: 1 });
  expect(nextProblem(groups, at('a.ts', 1), 1)?.line).toBe(5);
  expect(nextProblem(groups, at('a.ts', 5), 1)).toMatchObject({ path: 'b.ts', line: 2 });
  expect(nextProblem(groups, at('c.ts', 1), 1)).toMatchObject({ path: 'a.ts', line: 5 });
  expect(nextProblem(groups, at('b.ts', 2), -1)).toMatchObject({ path: 'a.ts', line: 5 });
  expect(nextProblem(groups, at('a.ts', 1), -1)).toMatchObject({ path: 'b.ts', line: 9 });
  expect(nextProblem([], at('a.ts', 1), 1)).toBeNull();
});
