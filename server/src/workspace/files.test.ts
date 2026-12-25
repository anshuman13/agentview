import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { listFiles, listFolders, readFileWithOriginal, safeResolve, writeFileText } from './files.js';
import { git } from './git.js';

describe('readFileWithOriginal access', () => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-files-')));
  const cwd = path.join(tmp, 'proj');
  const sshDir = path.join(tmp, '.ssh');
  mkdirSync(cwd);
  mkdirSync(sshDir);
  writeFileSync(path.join(cwd, 'a.txt'), 'hello');
  writeFileSync(path.join(sshDir, 'id_rsa'), 'key');
  symlinkSync(path.join(sshDir, 'id_rsa'), path.join(cwd, 'link.txt'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('refuses a symlink that resolves into a denied folder', async () => {
    await expect(readFileWithOriginal(cwd, 'link.txt')).rejects.toThrow('path is not viewable');
  });

  it('refuses the login files of other tools, not only key folders', async () => {
    for (const f of [
      '.codex/auth.json',
      '.mekk/openrouter.json',
      '.mekk/openrouter-private/settings.json',
      '.docker/config.json',
      '.kube/config',
      '.npmrc',
      '.config/gh/hosts.yml',
    ]) {
      mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
      writeFileSync(path.join(tmp, f), 'token');
      await expect(readFileWithOriginal(cwd, path.join(tmp, f))).rejects.toThrow('path is not viewable');
    }
  });

  it('refuses a relative write through a link that leaves the project', async () => {
    mkdirSync(path.join(tmp, 'outside'));
    symlinkSync(path.join(tmp, 'outside'), path.join(cwd, 'out'));
    await expect(writeFileText(cwd, 'out/x.txt', 'hi')).rejects.toThrow('path outside project');
  });

  it('refuses denied folders even inside the cwd', async () => {
    mkdirSync(path.join(cwd, '.ssh'));
    writeFileSync(path.join(cwd, '.ssh', 'id_rsa'), 'key');
    await expect(readFileWithOriginal(cwd, '.ssh/id_rsa')).rejects.toThrow('path is not viewable');
  });
});

describe('listFiles', () => {
  it('leaves out deleted files and keeps names git would quote', async () => {
    const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-list-')));
    try {
      await git(dir, ['init', '-q']);
      for (const f of ['gone.txt', 'kept.txt', 'grønn.txt']) writeFileSync(path.join(dir, f), '');
      await git(dir, ['add', '.']);
      rmSync(path.join(dir, 'gone.txt'));
      expect(await listFiles(dir)).toEqual(['grønn.txt', 'kept.txt']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('safeResolve', () => {
  it('refuses paths that leave the project', () => {
    expect(() => safeResolve('/repo', '../x')).toThrow('path outside project');
    expect(() => safeResolve('/repo', '/etc/passwd')).toThrow('path outside project');
    expect(() => safeResolve('/repo', 'a/../../x')).toThrow('path outside project');
    expect(() => safeResolve('/repo', '/repo2/x')).toThrow('path outside project');
  });
});

it('listFolders gives the folders by name without hidden ones and files, and stops at the home folder', async () => {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-home-')));
  const before = process.env.HOME;
  process.env.HOME = home;
  try {
    for (const f of ['work/b10', 'work/b2', 'work/.git']) mkdirSync(path.join(home, f), { recursive: true });
    const work = path.join(home, 'work');
    writeFileSync(path.join(work, 'a.txt'), '');
    symlinkSync(path.join(work, 'b2'), path.join(work, 'link'));
    expect(await listFolders('')).toEqual({ path: home, folders: ['work'] });
    expect(await listFolders(work)).toEqual({ path: work, parent: home, folders: ['b2', 'b10', 'link'] });
  } finally {
    process.env.HOME = before;
    rmSync(home, { recursive: true, force: true });
  }
});
