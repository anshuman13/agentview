import { describe, expect, it } from 'bun:test';
import {
  dismissFinding,
  findingKey,
  getFindings,
  parseFindings,
  restoreFinding,
  reviewTarget,
  saveFindings,
} from './findings.js';

describe('review findings', () => {
  it('knows what a /code-review prompt targets', () => {
    expect(reviewTarget('/code-review 123')).toBe('123');
    expect(reviewTarget('  /code-review')).toBe('local');
    expect(reviewTarget('/code-review --fix')).toBe('local');
    expect(reviewTarget('fix the tests')).toBeNull();
  });

  it('reads a ReportFindings call and drops what it cannot place', () => {
    const list = parseFindings({
      findings: [
        {
          file: 'a.ts',
          line: 3,
          summary: 'Off by one',
          failure_scenario: 'empty list crashes',
          verdict: 'CONFIRMED',
          category: 'correctness',
        },
        { file: 'b.ts', line: 'x', short_summary: 'No summary field' },
        { file: '', line: 1, summary: 'no file' },
        null,
      ],
    });
    expect(list).toEqual([
      {
        file: 'a.ts',
        line: 3,
        summary: 'Off by one',
        failure: 'empty list crashes',
        category: 'correctness',
        verdict: 'CONFIRMED',
      },
      { file: 'b.ts', line: 1, summary: 'No summary field' },
    ]);
    expect(parseFindings({})).toEqual([]);
    expect(findingKey(list[0])).toBe('a.ts:3:Off by one');
  });

  it('keeps findings per repo and target and hides dismissed ones for good', async () => {
    const a = { file: 'a.ts', line: 1, summary: 'one' };
    const b = { file: 'b.ts', line: 2, summary: 'two' };
    expect((await saveFindings('/r', '7', [a, b])).findings).toEqual([a, b]);
    expect((await dismissFinding('/r', '7', findingKey(a)))?.findings).toEqual([b]);
    expect((await saveFindings('/r', '7', [a, b])).findings).toEqual([b]);
    expect(await getFindings('/r', 'local')).toBeNull();
    expect((await getFindings('/r', '7'))?.findings).toEqual([b]);
  });

  it('puts a finding left by mistake back in its place', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map((n) => ({ file: `${n}.ts`, line: 1, summary: n }));
    await saveFindings('/r', '8', [a, b, c]);
    await dismissFinding('/r', '8', findingKey(a));
    expect(await dismissFinding('/r', '8', findingKey(b))).toMatchObject({ findings: [c], left: 2 });
    expect(await restoreFinding('/r', '8', findingKey(b))).toMatchObject({ findings: [b, c], left: 1 });
    expect((await saveFindings('/r', '8', [a, b, c])).findings).toEqual([b, c]);
  });
});
