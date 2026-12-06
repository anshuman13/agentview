import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { jsonFile } from './json.js';

describe('jsonFile', () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'jsonfile-'));
    file = path.join(dir, 'list.json');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('returns the fallback when the file is missing', async () => {
    expect(await jsonFile<string[]>(file, []).read()).toEqual([]);
  });

  it('copies an unparseable file aside before an update writes over it', async () => {
    await writeFile(file, '["a","b","c"');
    await jsonFile<string[]>(file, []).update((l) => [...l, 'd']);
    const aside = (await readdir(dir)).filter((f) => f.startsWith('list.json.bad-'));
    expect(aside.length).toBe(1);
    expect(await readFile(path.join(dir, aside[0] ?? ''), 'utf8')).toBe('["a","b","c"');
  });

  it('refuses an update when the file exists but cannot be read', async () => {
    await writeFile(file, '["a"]');
    await chmod(file, 0o200);
    await expect(jsonFile<string[]>(file, []).update((l) => [...l, 'd'])).rejects.toThrow();
    await chmod(file, 0o600);
    expect(await readFile(file, 'utf8')).toBe('["a"]');
  });

  it('keeps both items from concurrent updates', async () => {
    const store = jsonFile<string[]>(file, []);
    await Promise.all(
      ['a', 'b'].map((x) =>
        store.update(async (cur) => {
          await new Promise((r) => setTimeout(r, 10));
          return [...cur, x];
        }),
      ),
    );
    expect(JSON.parse(await readFile(file, 'utf8')).sort()).toEqual(['a', 'b']);
  });

  it('keeps every key when two loaded copies update one file', async () => {
    // A second module instance stands in for the other process (API server and agent host).
    const other = (await import('./json.js?other' as string)) as typeof import('./json.js');
    const a = jsonFile<Record<string, number>>(file, {});
    const b = other.jsonFile<Record<string, number>>(file, {});
    const slow = (k: string) => async (cur: Record<string, number>) => {
      await new Promise((r) => setTimeout(r, 5));
      return { ...cur, [k]: 1 };
    };
    await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).update(slow(`k${i}`))));
    expect(Object.keys(JSON.parse(await readFile(file, 'utf8'))).length).toBe(10);
    expect((await readdir(dir)).filter((f) => f.includes('.lock'))).toEqual([]);
  });

  it('leaves the file alone when fn throws and runs the next update', async () => {
    const store = jsonFile<string[]>(file, []);
    await store.update(() => ['a']);
    await expect(
      store.update(() => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await store.read()).toEqual(['a']);
    expect(await store.update((cur) => [...cur, 'b'])).toEqual(['a', 'b']);
  });

  it('skips the write when fn returns the same reference', async () => {
    const store = jsonFile<string[]>(file, []);
    await store.update((cur) => cur);
    await expect(readFile(file, 'utf8')).rejects.toThrow();
  });
});

describe('test guard', () => {
  it('fails a test run that skipped the preload and still has the real home', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'guard-'));
    const json = path.join(import.meta.dir, 'json.ts');
    await Bun.write(
      path.join(dir, 'probe.test.ts'),
      `import '${json}';\nimport { it } from 'bun:test';\nit('ok', () => {});\n`,
    );
    const run = Bun.spawnSync(['bun', 'test', 'probe'], {
      cwd: dir,
      env: { ...process.env, HOME: os.userInfo().homedir },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000,
    });
    await rm(dir, { recursive: true, force: true });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr.toString()).toContain('real home folder');
  });
});
