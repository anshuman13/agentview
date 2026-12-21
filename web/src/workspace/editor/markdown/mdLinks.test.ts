import { describe, expect, test } from 'bun:test';
import { linkProblems } from './mdLinks';

describe('linkProblems', () => {
  const files = ['docs/a.md', 'docs/b.md', 'docs/img/x.png'];
  const texts = new Map([['docs/b.md', '# Setup\n']]);
  test('warns on missing files and headings, leaves good, external and code links alone', () => {
    const text = [
      '# Intro',
      '[ok](b.md) [ok](#intro) [ok](b.md#setup) ![](img/x.png) [dir](img/) [web](https://x.dev/nope)',
      '[gone](missing.md) [bad](#nope) `[code](nope.md)`',
      '[x]: b.md#missing',
    ].join('\n');
    const found = linkProblems('docs/a.md', text, files, texts);
    expect(found.map((p) => [p.line, p.col, p.endCol, p.message])).toEqual([
      [3, 8, 18, "No file found at 'docs/missing.md'"],
      [3, 26, 31, "No heading found named '#nope'"],
      [4, 6, 18, "No heading found named '#missing'"],
    ]);
    expect(found.every((p) => p.severity === 'warning' && p.source === 'markdown')).toBe(true);
  });
});
