import { gitEnv, stubEnv, unstubAllEnvs } from '../../../testing.js';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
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
  it('accepts folders inside a root or a Paseo worktree', () => {
    expect(files.allowedFolder(path.join(home, 'work/shop'))).toBe(true);
    expect(files.allowedFolder('/srv/code/app/sub')).toBe(true);
    expect(files.allowedFolder(path.join(home, '.paseo/worktrees/abc123'))).toBe(true);
  });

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

describe('parseBranch', () => {
  it('reads the branch from git status -b', () => {
    expect(mod.parseBranch('## main...origin/main [ahead 1]')).toBe('main');
    expect(mod.parseBranch('## dev/ast-1/slug')).toBe('dev/ast-1/slug');
    expect(mod.parseBranch('## No commits yet on main')).toBe('main');
  });
});

describe('repoKind', () => {
  it('detects the kind of repo from its root files', () => {
    expect(mod.repoKind(['package.json', 'src'], '{"dependencies":{"react":"18"}}')).toBe('web');
    expect(mod.repoKind(['pyproject.toml', 'app'])).toBe('service');
    expect(mod.repoKind(['main.tf', 'README.md'])).toBe('infra');
    expect(mod.repoKind(['dbt_project.yml', 'models'])).toBe('data');
    expect(mod.repoKind(['Cargo.toml', 'src-tauri'])).toBe('app');
    expect(mod.repoKind(['README.md', 'guide.md', 'notes.md'])).toBe('docs');
    expect(mod.repoKind(['Makefile'])).toBe('other');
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

describe('paseo missing', () => {
  it('fails creating a worktree with a clear message', async () => {
    await expect(mod.createWorktree('/repo', 'main')).rejects.toThrow('paseo is not installed');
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

describe('removeHelperWorktree', () => {
  const sh = (cwd: string, cmd: string) => Bun.spawnSync(['sh', '-c', cmd], { cwd, env: gitEnv() }).exitCode;
  const repo = () => {
    const dir = path.join(os.tmpdir(), `helper-wt-${Math.random().toString(36).slice(2)}`);
    mkdirSync(dir, { recursive: true });
    sh(dir, 'git init -q -b main && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init');
    return dir;
  };
  const branchExists = (dir: string, b: string) => sh(dir, `git rev-parse --verify -q refs/heads/${b}`) === 0;

  it('removes a merged helper worktree and its branch, keeping a branch with commits main lacks', async () => {
    const dir = repo();
    const wt = (n: string) => path.join(dir, '.claude', 'worktrees', n);
    sh(
      dir,
      `git worktree add -q -b worktree-agent-a ${wt('agent-a')} && git worktree add -q -b worktree-agent-b ${wt('agent-b')}`,
    );
    sh(
      wt('agent-b'),
      'echo x > f && git add f && git -c user.name=t -c user.email=t@t commit -q -m b && echo y > dirty',
    );
    await mod.removeHelperWorktree({ path: wt('agent-a'), branch: 'worktree-agent-a' });
    await mod.removeHelperWorktree({ path: wt('agent-b'), branch: 'worktree-agent-b' });
    expect(existsSync(wt('agent-a'))).toBe(false);
    expect(existsSync(wt('agent-b'))).toBe(false);
    expect(branchExists(dir, 'worktree-agent-a')).toBe(false);
    expect(branchExists(dir, 'worktree-agent-b')).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});
