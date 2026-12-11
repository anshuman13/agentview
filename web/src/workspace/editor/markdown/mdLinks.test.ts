import { describe, expect, test } from 'bun:test';
import { headingSlugs, linkProblems, pathEntries, relativePath } from './mdLinks';

describe('headingSlugs', () => {
  test('matches the preview ids, repeats numbered, code and frontmatter skipped', () => {
    const text = [
      '---',
      '# not: a heading',
      '---',
      '# Hello, World!',
      '```',
      '# comment',
      '```',
      '## Hello World ##',
      '### `code` & More',
      '#',
    ].join('\n');
    expect(headingSlugs(text)).toEqual(['hello-world', 'hello-world-1', 'code-more', 'section']);
  });
});

describe('relativePath', () => {
  test('from a file to files beside, below and above it', () => {
    expect(relativePath('docs/a.md', 'docs/b.md')).toBe('b.md');
    expect(relativePath('docs/a.md', 'docs/img/x.png')).toBe('img/x.png');
    expect(relativePath('docs/features/a.md', 'web/src/x.ts')).toBe('../../web/src/x.ts');
    expect(relativePath('README.md', 'docs/a.md')).toBe('docs/a.md');
  });
});

describe('pathEntries', () => {
  const files = ['README.md', 'docs/a.md', 'docs/b.md', 'docs/img/x.png', 'web/src/x.ts'];
  test('lists the folder the typed path points at, folders first', () => {
    expect(pathEntries('docs/a.md', '', files)).toEqual(['img/', 'b.md']);
    expect(pathEntries('docs/a.md', './', files)).toEqual(['img/', 'b.md']);
    expect(pathEntries('docs/a.md', '../w', files)).toEqual(['docs/', 'web/', 'README.md']);
    expect(pathEntries('docs/a.md', 'img/x', files)).toEqual(['x.png']);
  });
});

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
