import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { formatFile, formatterFor, listFormatters, runFormatter } from './format.js';

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-format-')));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function put(rel: string, text = '') {
  const p = path.join(tmp, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
}

describe('formatterFor', () => {
  put('repo/node_modules/.bin/biome');
  put('repo/node_modules/.bin/prettier');
  put('repo/biome.json', '{}');
  put('repo/web/.prettierrc', '{}');
  put('repo/app/package.json', '{"name":"app","prettier":{}}');
  put('repo/lib/package.json', '{"name":"lib"}');
  const root = path.join(tmp, 'repo');
  const plain = path.join(tmp, 'plain');
  mkdirSync(plain);

  it('picks Biome from a biome.json with the project binary', () => {
    const f = formatterFor(root, path.join(root, 'lib/a.ts'));
    expect(f).toMatchObject({ tool: 'biome', cmd: path.join(root, 'node_modules/.bin/biome'), cwd: root });
  });

  it('picks the nearest Prettier config, from a .prettierrc or package.json', () => {
    expect(formatterFor(root, path.join(root, 'web/src/a.ts'))).toMatchObject({
      tool: 'prettier',
      cmd: path.join(root, 'node_modules/.bin/prettier'),
      cwd: path.join(root, 'web'),
    });
    expect(formatterFor(root, path.join(root, 'app/a.css'))).toMatchObject({ tool: 'prettier' });
  });

  it('falls back by language', () => {
    expect(formatterFor(plain, path.join(plain, 'main.go'))?.tool).toBe('gofmt');
    expect(formatterFor(plain, path.join(plain, 'lib.rs'))?.args).toEqual(['--emit', 'stdout']);
    expect(formatterFor(plain, path.join(plain, 'a.py'))?.tool).toBe('ruff');
    const own = formatterFor(plain, path.join(plain, 'a.tsx'));
    expect(own?.tool).toBe('biome');
    expect(own?.cmd).toEndWith('node_modules/.bin/biome');
  });

  it('skips a config whose binary is missing', () => {
    put('nobin/biome.json', '{}');
    const dir = path.join(tmp, 'nobin');
    expect(formatterFor(dir, path.join(dir, 'x.go'))?.tool).toBe('gofmt');
  });

  it('has no formatter for other files', async () => {
    expect(formatterFor(plain, path.join(plain, 'notes.txt'))).toBeNull();
    expect(await formatFile(plain, 'notes.txt', 'x')).toEqual({ error: 'none', none: true });
  });

  it('refuses paths outside the project', () => {
    expect(formatFile(plain, '../repo/a.ts', '')).rejects.toThrow('path outside project');
  });
});

describe('runFormatter', () => {
  const cwd = tmp;

  it('formats with AgentView biome when the project has none', async () => {
    const dir = path.join(tmp, 'own');
    mkdirSync(dir);
    expect(await formatFile(dir, 'a.ts', 'const  a = {b:1}\n')).toEqual({ text: 'const a = { b: 1 };\n' });
  });

  it('reports the first stderr line', async () => {
    const f = { tool: 'sh', cmd: 'sh', args: ['-c', 'echo; echo bad input >&2; echo more >&2; exit 1'], cwd };
    expect(await runFormatter(f, '')).toEqual({ error: 'sh: bad input' });
  });

  it('stops a slow run', async () => {
    expect(await runFormatter({ tool: 'slow', cmd: 'sleep', args: ['5'], cwd }, '', 100)).toEqual({
      error: 'slow took over 0.1 seconds',
    });
  });

  it('reports a missing formatter', async () => {
    expect(await runFormatter({ tool: 'gofmt', cmd: 'no-such-formatter-x', args: [], cwd }, '')).toEqual({
      error: 'gofmt is not installed',
    });
  });
});

describe('formatter list and pick', () => {
  put('both/node_modules/.bin/biome');
  put('both/node_modules/.bin/prettier');
  put('both/biome.json', '{}');
  put('both/web/.prettierrc', '{}');
  put('both/py/a.py');
  const root = path.join(tmp, 'both');

  it('lists the nearest config first, then the other, then the language formatter', () => {
    expect(listFormatters(root, 'web/a.ts')).toEqual([
      { id: 'prettier', label: 'Prettier', detail: 'web' },
      { id: 'biome', label: 'Biome', detail: 'repo root' },
    ]);
    expect(listFormatters(root, 'py/a.py').map((f) => f.id)).toEqual(['biome', 'ruff']);
    const plain = path.join(tmp, 'plain');
    expect(listFormatters(plain, 'a.ts')).toEqual([{ id: 'biome', label: 'Biome', detail: 'built in' }]);
    expect(listFormatters(plain, 'notes.txt')).toEqual([]);
  });

  it('formats with the forced formatter, or the first when it does not fit', async () => {
    const dir = path.join(tmp, 'forced');
    put('forced/node_modules/.bin/prettier', '#!/bin/sh\necho prettier\n');
    chmodSync(path.join(dir, 'node_modules/.bin/prettier'), 0o755);
    put('forced/.prettierrc', '{}');
    expect(await formatFile(dir, 'a.ts', 'const  a = 1\n')).toEqual({ text: 'prettier\n' });
    expect(await formatFile(dir, 'a.ts', 'const  a = 1\n', 'biome')).toEqual({ text: 'const a = 1;\n' });
    expect(await formatFile(dir, 'a.ts', 'x', 'gofmt')).toEqual({ text: 'prettier\n' });
  });
});
