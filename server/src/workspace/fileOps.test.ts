import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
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
  it('refuses paths outside the project, the root and .git', async () => {
    await expect(createPath(cwd, '../x.ts', false)).rejects.toThrow('outside project');
    await expect(renamePath(cwd, 'lib/a.ts', '../../a.ts')).rejects.toThrow('outside project');
    await expect(deletePath(cwd, '.', trash)).rejects.toThrow('outside project');
    await expect(deletePath(cwd, '.git', trash)).rejects.toThrow('.git');
    await expect(createPath(cwd, '.git/hooks/x', false)).rejects.toThrow('.git');
  });

  it('makes new folders in a project reached through a link', async () => {
    const link = path.join(tmp, 'link');
    symlinkSync(cwd, link);
    await createPath(link, 'new.ts', false);
    expect(await renamePath(link, 'new.ts', 'lib/deep/new.ts')).toEqual({ path: 'lib/deep/new.ts' });
  });

  it('refuses a new folder behind a link that leaves the project', async () => {
    symlinkSync(trash, path.join(cwd, 'out'));
    await expect(createPath(cwd, 'out/new/x.ts', false)).rejects.toThrow('outside project');
    expect(existsSync(path.join(trash, 'new'))).toBe(false);
  });
});
