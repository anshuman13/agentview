import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { gitEnv } from '../../../testing.js';
import { readFileWithOriginal } from './files.js';
import { globSpecs, hitText, searchFiles, searchOptions, searchPlaces } from './search.js';

describe('searchFiles', () => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-search-')));
  mkdirSync(path.join(tmp, 'src', 'deep'), { recursive: true });
  writeFileSync(path.join(tmp, 'src', 'a.ts'), 'const x = 1;\n  const Needle = 2;\n');
  writeFileSync(path.join(tmp, 'src', 'deep', 'b.ts'), 'needles = 3; needle(4)\n');
  writeFileSync(path.join(tmp, 'notes.md'), 'a needle here\n');
  writeFileSync(path.join(tmp, 'skip.log'), 'needle\n');
  writeFileSync(path.join(tmp, '.gitignore'), '*.log\n');
  writeFileSync(path.join(tmp, 'many.txt'), Array.from({ length: 250 }, (_, i) => `hit ${i}`).join('\n'));
  execFileSync('git', ['init', '-q'], { cwd: tmp, env: gitEnv() });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const paths = async (q: string, o = {}) => (await searchFiles(tmp, q, o)).hits.map((h) => `${h.path}:${h.line}`);

  it('finds path:line hits with match ranges, case-insensitive, without ignored files', async () => {
    const { hits, more } = await searchFiles(tmp, 'needle');
    expect(more).toBe(false);
    expect(hits).toEqual([
      { path: 'notes.md', line: 1, text: 'a needle here', ranges: [[2, 8]] },
      { path: 'src/a.ts', line: 2, text: 'const Needle = 2;', ranges: [[6, 12]] },
      {
        path: 'src/deep/b.ts',
        line: 1,
        text: 'needles = 3; needle(4)',
        ranges: [
          [0, 6],
          [13, 19],
        ],
      },
    ]);
  });

  it('matches case, whole words and regex', async () => {
    expect(await paths('Needle', { caseSensitive: true })).toEqual(['src/a.ts:2']);
    const word = await searchFiles(tmp, 'needle', { wholeWord: true });
    expect(word.hits.find((h) => h.path === 'src/deep/b.ts')?.ranges).toEqual([[13, 19]]);
    expect(await paths('needle\\(\\d\\)', { regex: true })).toEqual(['src/deep/b.ts:1']);
    expect(await paths('ne+dle', {})).toEqual([]);
    expect((await searchFiles(tmp, 'a(b', { regex: true })).error).toBeTruthy();
  });

  it('caps the hits at 200 and ignores short queries', async () => {
    const res = await searchFiles(tmp, 'hit ');
    expect(res.hits.length).toBe(200);
    expect(res.more).toBe(true);
    expect((await searchFiles(tmp, 'a')).hits).toEqual([]);
  });

  it('counts every place for a replace, past the 200 it shows', async () => {
    const [many] = (await searchPlaces(tmp, 'hit ')).files;
    expect([many.path, many.places, many.lines.at(-1)]).toEqual(['many.txt', 250, 250]);
    const { files } = await searchPlaces(tmp, 'needle');
    expect(files.map((f) => [f.path, f.lines, f.places])).toEqual([
      ['notes.md', [1], 1],
      ['src/a.ts', [2], 1],
      ['src/deep/b.ts', [1], 2],
    ]);
    // The mtime a write of the file is checked against.
    expect(files[0].mtime).toBe((await readFileWithOriginal(tmp, 'notes.md')).mtime ?? 0);
  });

  it('names files from the chat folder inside the repo, and counts globs from it', async () => {
    const src = path.join(tmp, 'src');
    const from = async (o = {}) => (await searchFiles(src, 'needle', o)).hits.map((h) => h.path);
    expect(await from()).toEqual(['a.ts', 'deep/b.ts']);
    expect(await from({ include: 'deep/b.ts' })).toEqual(['deep/b.ts']);
    expect(await from({ include: 'src/a.ts' })).toEqual([]);
    expect(await from({ exclude: 'deep/' })).toEqual(['a.ts']);
    expect(await readFileWithOriginal(src, 'a.ts')).toMatchObject({ content: 'const x = 1;\n  const Needle = 2;\n' });
    execFileSync('git', ['config', 'grep.fullName', 'true'], { cwd: tmp, env: gitEnv() });
    expect(await from()).toEqual(['a.ts', 'deep/b.ts']);
  });

  it('names files from the folder when it has no git', async () => {
    const plain = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-search-plain-')));
    try {
      mkdirSync(path.join(plain, 'deep'));
      writeFileSync(path.join(plain, 'deep', 'c.ts'), 'needle\n');
      expect((await searchFiles(plain, 'needle')).hits.map((h) => h.path)).toEqual(['deep/c.ts']);
      expect((await searchFiles(path.join(plain, 'deep'), 'needle')).hits.map((h) => h.path)).toEqual(['c.ts']);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
});

it('sends the part of a very long line that holds the match', () => {
  const full = `  ${'word '.repeat(100)}needle ${'word '.repeat(100)}`;
  const at = full.indexOf('needle');
  const { text, ranges } = hitText(full, [[at, at + 6]]);
  expect(text.length).toBe(301);
  expect(text.startsWith('…')).toBe(true);
  expect(ranges.map(([a, b]) => text.slice(a, b))).toEqual(['needle']);
});

it('reads the options from the query string and turns globs into pathspecs', () => {
  expect(searchOptions(new URLSearchParams('case=1&regex=1&include=*.ts'))).toEqual({
    caseSensitive: true,
    wholeWord: false,
    regex: true,
    include: '*.ts',
    exclude: undefined,
  });
  expect(globSpecs(' *.ts, src/web/ ', true)).toEqual([
    ':(exclude,glob)**/*.ts',
    ':(exclude,glob)**/*.ts/**',
    ':(exclude,glob)src/web',
    ':(exclude,glob)src/web/**',
  ]);
});
