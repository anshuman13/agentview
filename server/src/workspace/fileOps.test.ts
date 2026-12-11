import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { createPath, deletePath, renamePath } from './fileOps.js';

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-fileops-')));
const cwd = path.join(tmp, 'proj');
const trash = path.join(tmp, 'trash');
mkdirSync(path.join(cwd, '.git'), { recursive: true });
mkdirSync(trash);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('file operations', () => {
  it('creates files and folders, refusing a taken name', async () => {
    expect(await createPath(cwd, 'src/a.ts', false)).toEqual({ path: 'src/a.ts' });
    expect(await createPath(cwd, 'docs', true)).toEqual({ path: 'docs' });
    expect(readFileSync(path.join(cwd, 'src/a.ts'), 'utf8')).toBe('');
    await expect(createPath(cwd, 'src/a.ts', false)).rejects.toThrow('already exists');
  });

  it('renames into a new folder, refusing a taken target', async () => {
    writeFileSync(path.join(cwd, 'b.ts'), 'b');
    expect(await renamePath(cwd, 'src/a.ts', 'lib/a.ts')).toEqual({ path: 'lib/a.ts' });
    expect(existsSync(path.join(cwd, 'lib/a.ts'))).toBe(true);
    await expect(renamePath(cwd, 'b.ts', 'lib/a.ts')).rejects.toThrow('already exists');
  });

  it('moves a deleted path to the trash with a free name', async () => {
    writeFileSync(path.join(trash, 'b.ts'), 'old');
    expect(await deletePath(cwd, 'b.ts', trash)).toEqual({ trashed: true });
    expect(readFileSync(path.join(trash, 'b 2.ts'), 'utf8')).toBe('b');
    expect(await deletePath(cwd, 'docs', path.join(tmp, 'none'))).toEqual({ trashed: false });
    expect(existsSync(path.join(cwd, 'docs'))).toBe(false);
  });

  it('refuses paths outside the project, the root and .git', async () => {
    await expect(createPath(cwd, '../x.ts', false)).rejects.toThrow('outside project');
    await expect(renamePath(cwd, 'lib/a.ts', '../../a.ts')).rejects.toThrow('outside project');
    await expect(deletePath(cwd, '.', trash)).rejects.toThrow('outside project');
    await expect(deletePath(cwd, '.git', trash)).rejects.toThrow('.git');
    await expect(createPath(cwd, '.git/hooks/x', false)).rejects.toThrow('.git');
  });
});
