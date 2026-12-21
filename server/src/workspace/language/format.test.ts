import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { formatFile, formatterFor, runFormatter } from './format.js';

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
  const plain = path.join(tmp, 'plain');
  mkdirSync(plain);

  it('skips a config whose binary is missing', () => {
    put('nobin/biome.json', '{}');
    const dir = path.join(tmp, 'nobin');
    expect(formatterFor(dir, path.join(dir, 'x.go'))?.tool).toBe('gofmt');
  });

  it('refuses paths outside the project', () => {
    expect(formatFile(plain, '../repo/a.ts', '')).rejects.toThrow('path outside project');
  });
});

describe('runFormatter', () => {
  const cwd = tmp;

  it('stops a slow run', async () => {
    expect(await runFormatter({ tool: 'slow', cmd: 'sleep', args: ['5'], cwd }, '', 100)).toEqual({
      error: 'slow took over 0.1 seconds',
    });
  });
});
