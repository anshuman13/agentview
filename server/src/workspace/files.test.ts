import { gitEnv } from '../../../testing.js';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import {
  deleteSketch,
  listSketches,
  readFileWithOriginal,
  renameSketch,
  safeResolve,
  searchFiles,
  writeFileText,
} from './files.js';
import { execFileSync } from 'node:child_process';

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

  it('reads a file in the cwd, absolute or relative', async () => {
    expect((await readFileWithOriginal(cwd, 'a.txt')).content).toBe('hello');
    expect((await readFileWithOriginal(cwd, path.join(cwd, 'a.txt'))).content).toBe('hello');
  });

  it('flags images and binary files without reading them as text', async () => {
    writeFileSync(path.join(cwd, 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]));
    writeFileSync(path.join(cwd, 'a.bin'), Buffer.from([1, 2, 0, 3]));
    expect(await readFileWithOriginal(cwd, 'a.png')).toMatchObject({ image: true, content: '' });
    expect(await readFileWithOriginal(cwd, 'a.bin')).toMatchObject({ binary: true, content: '' });
  });

  it('reads absolute paths outside the cwd', async () => {
    expect((await readFileWithOriginal(cwd, '/etc/hosts')).content).not.toBe('');
  });

  it('refuses a symlink that resolves into a denied folder', async () => {
    await expect(readFileWithOriginal(cwd, 'link.txt')).rejects.toThrow('path is not viewable');
  });

  it('refuses the login files of other tools, not only key folders', async () => {
    for (const f of [
      '.codex/auth.json',
      '.agentview/openrouter.json',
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

describe('safeResolve', () => {
  it('resolves a relative path inside the project', () => {
    expect(safeResolve('/repo', 'src/a.ts')).toBe('/repo/src/a.ts');
    expect(safeResolve('/repo', '')).toBe('/repo');
    expect(safeResolve('/repo', 'src/../README.md')).toBe('/repo/README.md');
  });

  it('refuses paths that leave the project', () => {
    expect(() => safeResolve('/repo', '../x')).toThrow('path outside project');
    expect(() => safeResolve('/repo', '/etc/passwd')).toThrow('path outside project');
    expect(() => safeResolve('/repo', 'a/../../x')).toThrow('path outside project');
    expect(() => safeResolve('/repo', '/repo2/x')).toThrow('path outside project');
  });
});

describe('listSketches', () => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-sketches-')));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('is empty without a sketch folder', async () => {
    expect(await listSketches(tmp)).toEqual([]);
  });

  it('lists regular .html files newest first and skips symlinks, folders and other files', async () => {
    const dir = path.join(tmp, '.agentview/sketches');
    mkdirSync(path.join(dir, 'folder.html'), { recursive: true });
    writeFileSync(path.join(dir, 'old.html'), '<p>old</p>');
    writeFileSync(path.join(dir, 'new.html'), '<p>new</p>');
    writeFileSync(path.join(dir, 'notes.md'), 'x');
    writeFileSync(path.join(tmp, 'outside.html'), '<p>outside</p>');
    symlinkSync(path.join(tmp, 'outside.html'), path.join(dir, 'link.html'));
    utimesSync(path.join(dir, 'old.html'), 1, 1);
    expect((await listSketches(tmp)).map((s) => s.name)).toEqual(['new.html', 'old.html']);
    expect((await listSketches(tmp))[0].path).toBe('.agentview/sketches/new.html');
  });

  it('also lists the older .claude/sketches, where a name in .agentview/sketches wins', async () => {
    const old = path.join(tmp, '.claude/sketches');
    mkdirSync(old, { recursive: true });
    writeFileSync(path.join(old, 'new.html'), '<p>shadowed</p>');
    writeFileSync(path.join(old, 'legacy.html'), '<p>legacy</p>');
    utimesSync(path.join(old, 'legacy.html'), 2, 2);
    expect((await listSketches(tmp)).map((s) => s.path)).toEqual([
      '.agentview/sketches/new.html',
      '.claude/sketches/legacy.html',
      '.agentview/sketches/old.html',
    ]);
  });
});

describe('renameSketch and deleteSketch', () => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-sketch-edit-')));
  const dir = path.join(tmp, '.claude/sketches');
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('renames and deletes only regular sketch files, in the folder the sketch is in', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'a.html'), 'a');
    writeFileSync(path.join(dir, 'b.html'), 'b');
    writeFileSync(path.join(tmp, 'x.html'), 'x');
    symlinkSync(path.join(tmp, 'x.html'), path.join(dir, 'link.html'));
    expect(await renameSketch(tmp, 'a.html', 'login v2')).toEqual({
      name: 'login v2.html',
      path: '.claude/sketches/login v2.html',
    });
    expect(readFileSync(path.join(dir, 'login v2.html'), 'utf8')).toBe('a');
    await expect(renameSketch(tmp, 'b.html', 'login v2.html')).rejects.toThrow('exists');
    await expect(renameSketch(tmp, 'b.html', '../x')).rejects.toThrow('Not a valid');
    await expect(renameSketch(tmp, '../../x.html', 'y')).rejects.toThrow('not a sketch');
    await expect(deleteSketch(tmp, 'link.html')).rejects.toThrow('not found');
    mkdirSync(path.join(tmp, '.agentview/sketches'), { recursive: true });
    writeFileSync(path.join(tmp, '.agentview/sketches/c.html'), 'c');
    await expect(renameSketch(tmp, 'c.html', 'b')).rejects.toThrow('exists');
    expect((await renameSketch(tmp, 'c.html', 'd')).path).toBe('.agentview/sketches/d.html');
    await deleteSketch(tmp, 'b.html');
    await deleteSketch(tmp, 'd.html');
    expect((await listSketches(tmp)).map((s) => s.name)).toEqual(['login v2.html']);
    expect(readFileSync(path.join(tmp, 'x.html'), 'utf8')).toBe('x');
  });
});

describe('searchFiles', () => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-search-')));
  mkdirSync(path.join(tmp, 'src'));
  writeFileSync(path.join(tmp, 'src', 'a.ts'), 'const x = 1;\n  const Needle = 2;\n');
  writeFileSync(path.join(tmp, 'notes.md'), 'a needle here\n');
  writeFileSync(path.join(tmp, 'skip.log'), 'needle\n');
  writeFileSync(path.join(tmp, '.gitignore'), '*.log\n');
  writeFileSync(path.join(tmp, 'many.txt'), Array.from({ length: 250 }, (_, i) => `hit ${i}`).join('\n'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('finds path:line hits, case-insensitive, without ignored files', async () => {
    execFileSync('git', ['init', '-q'], { cwd: tmp, env: gitEnv() });
    const { hits, more } = await searchFiles(tmp, 'needle');
    expect(more).toBe(false);
    expect(hits).toEqual([
      { path: 'notes.md', line: 1, text: 'a needle here' },
      { path: 'src/a.ts', line: 2, text: 'const Needle = 2;' },
    ]);
  });

  it('caps the hits at 200 and ignores short queries', async () => {
    const res = await searchFiles(tmp, 'hit ');
    expect(res.hits.length).toBe(200);
    expect(res.more).toBe(true);
    expect((await searchFiles(tmp, 'a')).hits).toEqual([]);
  });

  it('searches a folder that is not a repo', async () => {
    rmSync(path.join(tmp, '.git'), { recursive: true, force: true });
    expect((await searchFiles(tmp, 'needle')).hits.map((h) => h.path)).toContain('notes.md');
  });
});
