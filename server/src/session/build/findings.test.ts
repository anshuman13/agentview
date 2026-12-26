import { describe, expect, it } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Finding } from '../../../../shared/protocol.js';
import prompts from '../../../../shared/fixtures/finding-prompts.json' with { type: 'json' };
import cases from '../../../../shared/fixtures/findings.json' with { type: 'json' };
import {
  dismissFinding,
  findingKey,
  findingsOf,
  fixingFindings,
  fixPrompt,
  getFindings,
  ordered,
  parseFindings,
  restoreFinding,
  reviewTarget,
  saveFindings,
  withCode,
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
    expect((await saveFindings('/r', '7', [a, b])).findings).toMatchObject([a, b]);
    expect((await dismissFinding('/r', '7', findingKey(a)))?.findings).toMatchObject([b]);
    expect((await saveFindings('/r', '7', [a, b])).findings).toMatchObject([b]);
    expect(await getFindings('/r', 'local')).toBeNull();
    expect((await getFindings('/r', '7'))?.findings).toMatchObject([b]);
  });

  it('puts a finding left by mistake back in its place', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map((n) => ({ file: `${n}.ts`, line: 1, summary: n }));
    await saveFindings('/r', '8', [a, b, c]);
    await dismissFinding('/r', '8', findingKey(a));
    expect(await dismissFinding('/r', '8', findingKey(b))).toMatchObject({ findings: [c], done: 2 });
    expect(await restoreFinding('/r', '8', findingKey(b))).toMatchObject({ findings: [b, c], done: 1 });
    expect((await saveFindings('/r', '8', [a, b, c])).findings).toMatchObject([b, c]);
  });

  it('puts the serious ones of 60 first', () => {
    const all = ordered(cases.review as Finding[]);
    expect(all.map((f) => f.summary)).toEqual(cases.order);
    expect(all.filter((f) => f.weight === 'serious')).toHaveLength(cases.serious);
  });

  it('gives a chat its last review, and keeps what was left or sent after a restart', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map((n) => ({ file: `${n}.ts`, line: 1, summary: n }));
    await saveFindings('/q', '3', [a], { id: 'c1', sessionId: null });
    await Bun.sleep(2);
    await saveFindings('/q', 'local', [a, b, c], { id: 'c1', sessionId: 's1' });
    await dismissFinding('/q', 'local', findingKey(a));
    await fixingFindings('/q', 'local', [findingKey(b)]);
    // A process of its own, which starts from the file.
    const script = `import { findingsOf } from ${JSON.stringify(path.join(import.meta.dir, 'findings.ts'))};
      console.log(JSON.stringify(await findingsOf('/q', { id: 'c9', sessionId: 's1' })));`;
    const later = JSON.parse(await Bun.$`bun -e ${script}`.text());
    expect(later).toMatchObject({ target: 'local', chat: 'c9', findings: [c], done: 2 });
    expect(await findingsOf('/q', { id: 'c2', sessionId: null })).toBeNull();
    // A new review names a finding again that was not fixed, but not one you left.
    const by = { id: 'c1', sessionId: 's1' };
    expect((await saveFindings('/q', 'local', [a, b, c], by)).findings).toMatchObject([b, c]);
  });

  it('keeps the lines a finding is about, but none from outside the project', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'findings-'));
    await writeFile(path.join(dir, 'a.ts'), '1\n2\n3\n4\n5\n6');
    const at = (file: string, line: number) => ({ file, line, summary: 'x' });
    const all = [at('a.ts', 2), at('a.ts', 99), at('../../etc/hosts', 1), at('gone.ts', 1)];
    const code = (await withCode(dir, 'local', all)).map((f) => f.code);
    expect(code).toEqual([{ start: 1, lines: ['1', '2', '3', '4', '5'] }, undefined, undefined, undefined]);
    expect((await withCode(dir, '12', all))[0].code).toBeUndefined();
  });

  it('says what to fix', () => {
    for (const c of prompts) expect(fixPrompt(c.findings), c.name).toBe(c.one ?? c.all ?? '');
  });
});
