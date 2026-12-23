import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'bun:test';

import { sh } from './testRepo.js';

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

describe('removeMergedHelper', () => {
  function helper(repo: string, name: string) {
    const dir = path.join(repo, '.claude/worktrees', name);
    sh(repo, 'worktree', 'add', '-q', '-b', `worktree-${name}`, dir);
    return { path: dir, branch: `worktree-${name}` };
  }
  const commit = (dir: string, text: string, subject: string) => {
    writeFileSync(path.join(dir, 'a.txt'), text);
    sh(dir, 'add', '-A');
    sh(dir, 'commit', '-q', '-m', subject);
  };

  it('removes a merged helper, also one picked with a conflict, and keeps unmerged or uncommitted work', async () => {
    const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'helpers-')));
    sh(repo, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, '.gitignore'), '.claude\n');
    commit(repo, 'one\n', 'Start');
    const [picked, solved, unmerged, open] = ['picked', 'solved', 'unmerged', 'open'].map((n) => helper(repo, n));
    commit(picked.path, 'two\n', 'Two');
    commit(solved.path, 'three\n', 'Three');
    commit(unmerged.path, 'four\n', 'Four');
    writeFileSync(path.join(open.path, 'new.txt'), 'x');
    sh(repo, 'cherry-pick', picked.branch);
    expect(() => sh(repo, 'cherry-pick', solved.branch)).toThrow();
    writeFileSync(path.join(repo, 'a.txt'), 'two\nthree\n');
    sh(repo, 'add', '-A');
    sh(repo, '-c', 'core.editor=true', 'cherry-pick', '--continue');

    const gone: boolean[] = [];
    for (const w of [picked, solved, unmerged, open]) gone.push(await mod.removeMergedHelper(repo, w));
    expect(gone).toEqual([true, true, false, false]);
    expect([picked, solved, unmerged, open].map((w) => existsSync(w.path))).toEqual([false, false, true, true]);
    expect(sh(repo, 'branch', '--list', 'worktree-*').match(/worktree-\w+/g)).toEqual([
      'worktree-open',
      'worktree-unmerged',
    ]);
    rmSync(repo, { recursive: true, force: true });
  });
});

describe('looseIn', () => {
  it('leaves the index alone, so a git command of the agent there never meets its lock', async () => {
    const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'loose-')));
    sh(repo, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '-q', '-m', 'Start');
    // Another time on the same file is what makes a plain git status lock and rewrite the index.
    utimesSync(path.join(repo, 'a.txt'), 1, 1);
    const index = () => readFileSync(path.join(repo, '.git/index'));
    const before = index();
    expect((await mod.looseIn(repo)).files).toEqual([]);
    expect(index().equals(before)).toBe(true);
    sh(repo, 'status');
    expect(index().equals(before)).toBe(false);
    rmSync(repo, { recursive: true, force: true });
  });
});
