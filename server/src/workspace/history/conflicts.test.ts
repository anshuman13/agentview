import { chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import { post, tempRepo, write } from './testRepo.js';

describe('resolve file', () => {
  function both() {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'base\n');
    write(r.dir, 'b.txt', 'base\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    r.sh(['checkout', '-q', '-b', 'side']);
    write(r.dir, 'a.txt', 'side\n');
    r.sh(['rm', '-q', 'b.txt']);
    r.sh(['commit', '-q', '-am', 'side']);
    r.sh(['checkout', '-q', 'main']);
    write(r.dir, 'a.txt', 'main\n');
    write(r.dir, 'b.txt', 'main\n');
    write(r.dir, 'c.txt', 'c\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'main']);
    expect(() => r.sh(['merge', '-q', 'side'])).toThrow();
    return r;
  }

  it('takes a text conflict from either side and stages it', async () => {
    const r = both();
    await post(r.dir, 'resolve-file', { path: 'a.txt', side: 'theirs' });
    expect(readFileSync(path.join(r.dir, 'a.txt'), 'utf8')).toBe('side\n');
    expect(r.sh(['status', '--porcelain', '--', 'a.txt'])).toBe('M  a.txt');
    const s = both();
    await post(s.dir, 'resolve-file', { path: 'a.txt', side: 'ours' });
    expect(readFileSync(path.join(s.dir, 'a.txt'), 'utf8')).toBe('main\n');
    expect(s.sh(['status', '--porcelain', '--', 'a.txt'])).toBe('');
    const e = both();
    const marked = readFileSync(path.join(e.dir, 'a.txt'), 'utf8');
    write(e.dir, 'a.txt', `${marked}extra\n`);
    await expect(post(e.dir, 'resolve-file', { path: 'a.txt', side: 'ours' })).rejects.toThrow(
      'a.txt has edits beyond the conflict markers',
    );
    await post(e.dir, 'resolve-file', { path: 'a.txt', side: 'ours', force: true });
    expect(readFileSync(path.join(e.dir, 'a.txt'), 'utf8')).toBe('main\n');
  });

  it('keeps or removes a modify/delete file, and refuses a file without conflicts', async () => {
    const r = both();
    await post(r.dir, 'resolve-file', { path: 'b.txt', side: 'theirs' });
    expect(r.sh(['status', '--porcelain', '--', 'b.txt'])).toBe('D  b.txt');
    const s = both();
    await post(s.dir, 'resolve-file', { path: 'b.txt', side: 'ours' });
    expect(readFileSync(path.join(s.dir, 'b.txt'), 'utf8')).toBe('main\n');
    expect(s.sh(['ls-files', '-u', '--', 'b.txt'])).toBe('');
    await expect(post(s.dir, 'resolve-file', { path: 'c.txt', side: 'ours' })).rejects.toThrow('has no conflicts');
    await expect(post(s.dir, 'resolve-file', { path: 'a.txt', side: 'mine' })).rejects.toThrow('side must be');
  });

  function inFolder(name: string, content: (side: string) => string | Buffer) {
    const r = tempRepo();
    const sub = path.join(r.dir, 'sub');
    const file = path.join(sub, name);
    const commit = (side: string) => {
      writeFileSync(file, content(side));
      r.sh(['add', '.']);
      r.sh(['commit', '-q', '-m', side]);
    };
    mkdirSync(sub);
    commit('base');
    r.sh(['checkout', '-q', '-b', 'side']);
    commit('side');
    r.sh(['checkout', '-q', 'main']);
    commit('main');
    expect(() => r.sh(['merge', '-q', 'side'])).toThrow();
    const left = () => [r.dir, sub].flatMap((d) => readdirSync(d)).filter((f) => f.startsWith('.merge_file_'));
    return { ...r, sub, file, left };
  }

  for (const [side, kept] of [
    ['ours', 'main\n'],
    ['theirs', 'side\n'],
  ]) {
    it(`asks before it drops an edit for ${side} when the chat works in a subfolder`, async () => {
      const e = inFolder('a.ts', (s) => `${s}\n`);
      const edited = `${readFileSync(e.file, 'utf8')}extra\n`;
      writeFileSync(e.file, edited);
      await expect(post(e.sub, 'resolve-file', { path: 'a.ts', side })).rejects.toThrow(
        'a.ts has edits beyond the conflict markers',
      );
      expect(readFileSync(e.file, 'utf8')).toBe(edited);
      expect(e.left()).toEqual([]);
      await post(e.sub, 'resolve-file', { path: 'a.ts', side, force: true });
      expect(readFileSync(e.file, 'utf8')).toBe(kept);
      expect(e.left()).toEqual([]);
    });

    it(`takes ${side} without a question when nothing was edited in a subfolder`, async () => {
      const u = inFolder('a.ts', (s) => `${s}\n`);
      await post(u.sub, 'resolve-file', { path: 'a.ts', side });
      expect(readFileSync(u.file, 'utf8')).toBe(kept);
      expect(u.left()).toEqual([]);
    });
  }

  it('takes a binary file without a question, from the root and a subfolder', async () => {
    const bytes = (s: string) => Buffer.from(`\0${s}`);
    for (const folder of ['', 'sub']) {
      const r = inFolder('a.bin', bytes);
      const name = folder ? 'a.bin' : 'sub/a.bin';
      await post(path.join(r.dir, folder), 'resolve-file', { path: name, side: 'theirs' });
      expect(readFileSync(r.file)).toEqual(bytes('side'));
      expect(r.left()).toEqual([]);
    }
  });

  it('asks when the comparison of a text file fails', async () => {
    const r = inFolder('a.ts', (s) => `${s}\n`);
    chmodSync(r.dir, 0o555);
    try {
      await expect(post(r.sub, 'resolve-file', { path: 'a.ts', side: 'ours' })).rejects.toThrow(
        'a.ts has edits beyond the conflict markers',
      );
    } finally {
      chmodSync(r.dir, 0o755);
    }
    expect(r.left()).toEqual([]);
  });
});
