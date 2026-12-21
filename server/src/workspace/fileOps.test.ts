import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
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
});
