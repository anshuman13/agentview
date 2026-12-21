import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import { mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'bun:test';

const realExec = await import('../../../shared/node/exec.js').then((m) => ({ ...m }));

// Bun keeps a module mock for every later test file, so the real module goes back after this one.
const realModule = { ...(await import('../../../shared/node/exec.js')) };
afterAll(() => {
  vi.mock('../../../shared/node/exec.js', () => realModule);
  unstubAllEnvs();
});
vi.mock('../../../shared/node/exec.js', () => ({
  ...realExec,
  exec: async (cmd: string, ...rest: Parameters<typeof realExec.exec> extends [string, ...infer R] ? R : never) => {
    if (cmd === 'git') return realExec.exec(cmd, ...rest);
    throw Object.assign(new Error('Executable not found in $PATH: "paseo"'), { code: 'ENOENT' });
  },
}));

const home = os.homedir();
let mod: typeof import('./worktrees.js');
let files: typeof import('./files.js');

beforeAll(async () => {
  stubEnv('AGENTVIEW_ROOTS', '~/work:/srv/code');
  mod = await import('./worktrees.js');
  files = await import('./files.js');
});

describe('isWorkspaceRepo', () => {
  it('accepts a git checkout directly in a root and nothing deeper, hidden or without .git', () => {
    for (const name of ['shop/.git', 'notes', '.tries/shop-x/.git', 'shop/sub/.git'])
      mkdirSync(path.join(home, 'work', name), { recursive: true });
    expect(mod.isWorkspaceRepo(path.join(home, 'work/shop'))).toBe(true);
    expect(mod.isWorkspaceRepo(path.join(home, 'work/notes'))).toBe(false);
    expect(mod.isWorkspaceRepo(path.join(home, 'work/.tries/shop-x'))).toBe(false);
    expect(mod.isWorkspaceRepo(path.join(home, 'work/shop/sub'))).toBe(false);
    rmSync(path.join(home, 'work'), { recursive: true, force: true });
  });
});

describe('allowedFolder', () => {
  it('rejects the roots themselves and anything outside', () => {
    expect(files.allowedFolder(path.join(home, 'work'))).toBe(false);
    expect(files.allowedFolder('/etc')).toBe(false);
    expect(files.allowedFolder(home)).toBe(false);
  });

  it('does not match a sibling folder that shares the prefix', () => {
    expect(files.allowedFolder(path.join(home, 'work-evil/repo'))).toBe(false);
    expect(files.allowedFolder('/srv/codex/repo')).toBe(false);
  });
});

describe('createFolder', () => {
  it('rejects unknown workspaces and names that leave the workspace', async () => {
    await expect(mod.createFolder('elsewhere', 'x')).rejects.toThrow('Unknown workspace');
    await expect(mod.createFolder('work', '../evil')).rejects.toThrow('Use letters');
    await expect(mod.createFolder('work', 'a/b')).rejects.toThrow('Use letters');
    await expect(mod.createFolder('work', '.hidden')).rejects.toThrow('Use letters');
  });
});

describe('canRemove', () => {
  const now = 100 * 3600_000;
  it('waits 12 idle hours unless the PR merged and nothing is uncommitted', () => {
    expect(mod.canRemove({ open: false, dirty: 0, lastActive: now - 1000 }, now)).toBe(false);
    expect(mod.canRemove({ open: false, dirty: 0, lastActive: now - 1000, merged: 7 }, now)).toBe(true);
    expect(mod.canRemove({ open: false, dirty: 2, lastActive: now - 1000, merged: 7 }, now)).toBe(false);
    expect(mod.canRemove({ open: true, dirty: 0, lastActive: 0, merged: 7 }, now)).toBe(false);
    expect(mod.canRemove({ open: false, dirty: 3, lastActive: 0 }, now)).toBe(true);
  });
});
