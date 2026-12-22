import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { removeMemory, restoreMemory, saveMemory } from '../memory.js';
import { chatMemory, memoryDirs, memoryFolders } from './memory.js';

const root = mkdtempSync(path.join(os.tmpdir(), 'agentview-memory-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('chatMemory', () => {
  describe('saveMemory', () => {
    const cwd = path.join(root, 'save_repo');
    const account = path.join(root, 'save-account');
    const mem = path.join(account, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), 'memory');
    mkdirSync(cwd);
    mkdirSync(mem, { recursive: true });
    writeFileSync(path.join(cwd, 'CLAUDE.md'), '# Repo\n');
    writeFileSync(path.join(account, 'CLAUDE.md'), '# Account\n');
    writeFileSync(path.join(mem, 'MEMORY.md'), '- [Git](git.md)\n');
    writeFileSync(path.join(mem, 'big.md'), 'x'.repeat(20_001));
    writeFileSync(path.join(mem, 'notes.txt'), 'not markdown');
    const outside = path.join(root, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'secret.md'), 'secret');
    symlinkSync(path.join(outside, 'secret.md'), path.join(mem, 'link.md'));
    const list = () => chatMemory(cwd, [account]);

    it('refuses instruction files, files over the cap, non-md files and paths not in the list', async () => {
      const files = await list();
      for (const p of [
        path.join(cwd, 'CLAUDE.md'),
        path.join(account, 'CLAUDE.md'),
        path.join(mem, 'big.md'),
        path.join(mem, 'notes.txt'),
        path.join(mem, 'missing.md'),
      ]) {
        await expect(saveMemory(files, p, 'changed')).rejects.toThrow();
      }
      expect(readFileSync(path.join(cwd, 'CLAUDE.md'), 'utf8')).toBe('# Repo\n');
      expect(readFileSync(path.join(account, 'CLAUDE.md'), 'utf8')).toBe('# Account\n');
    });

    it('refuses traversal and symlinks out of the memory folder', async () => {
      const files = await list();
      await expect(
        saveMemory(files, path.join(mem, '..', '..', '..', '..', 'outside', 'secret.md'), 'changed'),
      ).rejects.toThrow();
      await expect(saveMemory(files, path.join(mem, 'link.md'), 'changed')).rejects.toThrow();
      expect(readFileSync(path.join(outside, 'secret.md'), 'utf8')).toBe('secret');
    });

    it('refuses a file in a memory folder that is not under a projects folder', async () => {
      const stray = path.join(root, 'stray', 'memory');
      mkdirSync(stray, { recursive: true });
      writeFileSync(path.join(stray, 'a.md'), 'a');
      await expect(
        saveMemory(
          [{ path: path.join(stray, 'a.md'), name: 'a', description: '', text: 'a', editable: true, at: 0 }],
          path.join(stray, 'a.md'),
          'changed',
        ),
      ).rejects.toThrow();
      expect(readFileSync(path.join(stray, 'a.md'), 'utf8')).toBe('a');
    });
  });

  describe('removeMemory and restoreMemory', () => {
    const cwd = path.join(root, 'move_repo');
    const account = path.join(root, 'move-account');
    const mem = path.join(account, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), 'memory');
    const git = path.join(mem, 'git.md');
    const index = path.join(mem, 'MEMORY.md');
    const raw = '---\nname: git-workflow\ndescription: "push after rebase"\n---\n\nAlways rebase.\n';
    const indexText = '- [Git](git.md) - push after rebase\n- [Tests](tests.md)\n- [Git again](./git.md)\n';
    const outside = path.join(root, 'move-outside');
    mkdirSync(cwd);
    mkdirSync(mem, { recursive: true });
    mkdirSync(outside);
    writeFileSync(path.join(cwd, 'CLAUDE.md'), '# Repo\n');
    writeFileSync(path.join(mem, 'tests.md'), 'Run bun test.\n');
    writeFileSync(path.join(mem, 'notes.txt'), 'not markdown');
    writeFileSync(path.join(outside, 'secret.md'), 'secret');
    symlinkSync(path.join(outside, 'secret.md'), path.join(mem, 'link.md'));
    const list = () => chatMemory(cwd, [account]);
    const reset = () => {
      writeFileSync(git, raw);
      writeFileSync(index, indexText);
    };

    it('removes the file and only its index lines, and restore puts both back exactly', async () => {
      reset();
      const removed = await removeMemory(await list(), git);
      expect(removed).toEqual({ raw, lines: ['- [Git](git.md) - push after rebase', '- [Git again](./git.md)'] });
      expect(existsSync(git)).toBe(false);
      expect(readFileSync(index, 'utf8')).toBe('- [Tests](tests.md)\n');
      await restoreMemory(memoryDirs(cwd, [account]), git, removed.raw, removed.lines);
      expect(readFileSync(git, 'utf8')).toBe(raw);
      expect(readFileSync(index, 'utf8')).toBe(
        '- [Tests](tests.md)\n- [Git](git.md) - push after rebase\n- [Git again](./git.md)\n',
      );
      expect(readdirSync(mem).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    });

    it('refuses MEMORY.md, instruction files, non-md files, unlisted paths, traversal and symlinks', async () => {
      reset();
      const files = await list();
      const tries = [
        index,
        path.join(cwd, 'CLAUDE.md'),
        path.join(mem, 'notes.txt'),
        path.join(mem, 'missing.md'),
        path.join(mem, '..', '..', '..', '..', 'move-outside', 'secret.md'),
        path.join(mem, 'link.md'),
      ];
      for (const p of tries) await expect(removeMemory(files, p)).rejects.toThrow();
      expect(readFileSync(index, 'utf8')).toBe(indexText);
      expect(readFileSync(path.join(cwd, 'CLAUDE.md'), 'utf8')).toBe('# Repo\n');
      expect(readFileSync(path.join(outside, 'secret.md'), 'utf8')).toBe('secret');
      expect(existsSync(path.join(mem, 'notes.txt'))).toBe(true);
    });

    it('refuses a restore into a foreign folder, over a file, of MEMORY.md, a non-md file or a line that links elsewhere', async () => {
      reset();
      const dirs = memoryDirs(cwd, [account]);
      const foreign = path.join(root, 'foreign', 'projects', 'x', 'memory');
      mkdirSync(foreign, { recursive: true });
      symlinkSync(foreign, path.join(mem, 'via'));
      await expect(restoreMemory(dirs, path.join(foreign, 'new.md'), 'x', [])).rejects.toThrow();
      await expect(restoreMemory(dirs, path.join(mem, 'via', 'new.md'), 'x', [])).rejects.toThrow();
      await expect(restoreMemory(dirs, path.join(mem, '..', 'memory', '..', 'new.md'), 'x', [])).rejects.toThrow();
      await expect(restoreMemory(dirs, git, 'changed', [])).rejects.toThrow();
      await expect(restoreMemory(dirs, index, 'changed', [])).rejects.toThrow();
      await expect(restoreMemory(dirs, path.join(mem, 'new.txt'), 'x', [])).rejects.toThrow();
      await expect(restoreMemory(dirs, path.join(mem, 'new.md'), 'x', ['- [Other](other.md)'])).rejects.toThrow();
      expect(readdirSync(foreign)).toEqual([]);
      expect(readFileSync(git, 'utf8')).toBe(raw);
      expect(readFileSync(index, 'utf8')).toBe(indexText);
      expect(existsSync(path.join(mem, 'new.md'))).toBe(false);
    });
  });
});

describe('memoryFolders', () => {
  it('finds the folders on disk behind the names Claude keeps memory under', async () => {
    const top = path.join(root, 'disk');
    const account = path.join(root, 'folders-account');
    const slug = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
    const own = (cwd: string) => path.join(account, 'projects', slug(cwd), 'memory');
    const kept = path.join(top, 'work_space', 'my-app');
    const empty = path.join(top, 'work_space', 'empty');
    const gone = path.join(top, 'work_space', 'gone');
    for (const d of [kept, empty, own(kept), own(empty), own(gone), path.join(top, 'work')])
      mkdirSync(d, { recursive: true });
    for (const d of [kept, gone]) writeFileSync(path.join(own(d), 'git.md'), 'Rebase first.\n');
    expect(await memoryFolders([account], top)).toEqual([kept]);
  });
});
