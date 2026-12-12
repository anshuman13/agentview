import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import { post, tempRepo, write } from './testRepo.js';

describe('resolve file', () => {
  // main and side both change a.txt; side deletes b.txt that main changes.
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
});
