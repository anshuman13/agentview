import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import cases from '../../../../shared/fixtures/conflict-marks.json' with { type: 'json' };
import { gitRoute } from '../git.js';
import { marksText } from './marks.js';
import { post, tempRepo, write } from './testRepo.js';

const MARKED = 'one\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> side\n';
const commit = (dir: string, body: Record<string, unknown> = {}) =>
  gitRoute(dir, 'commit', new URLSearchParams(), { message: 'Next', ...body });

describe('marks of a conflict', () => {
  function repo() {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'one\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    const stage = (file: string, text: string) => {
      write(r.dir, file, text);
      r.sh(['add', '.']);
    };
    return { ...r, stage, last: () => r.sh(['log', '-1', '--format=%s']) };
  }

  it('says the sentence both apps read', () => {
    for (const c of cases) if (c.file && c.line) expect(marksText(c.file, c.line, c.others)).toBe(c.text);
  });

  it('refuses a commit with the file and the line, and takes it after a yes', async () => {
    const r = repo();
    r.stage('a.txt', MARKED);
    await expect(commit(r.dir)).rejects.toThrow('a.txt still has the marks of a conflict on line 2');
    await expect(post(r.dir, 'commit', { message: 'Next', amend: true })).rejects.toThrow('on line 2');
    expect(r.last()).toBe('init');
    await commit(r.dir, { force: true });
    expect(r.last()).toBe('Next');
    // The marks are in the last commit now, so another change to the file goes through.
    r.stage('a.txt', `${MARKED}more\n`);
    await commit(r.dir, { message: 'After' });
    expect(r.last()).toBe('After');
  });

  it('finds one end that was left, in files with odd names and outside the folder', async () => {
    const r = repo();
    mkdirSync(path.join(r.dir, 'sub'));
    writeFileSync(path.join(r.dir, 'sub/x'), 'x');
    r.stage('[é] "b".txt', 'x\ny\r\n>>>>>>> side\r\n');
    await expect(commit(path.join(r.dir, 'sub'))).rejects.toThrow(
      '../[é] "b".txt still has the marks of a conflict on line 3',
    );
    r.stage('c.txt', MARKED);
    await expect(commit(r.dir)).rejects.toThrow('on line 3, and 1 other file too');
  });

  it('takes a heading, a longer row and a quoted mark', async () => {
    const r = repo();
    r.stage('a.txt', 'Title\n=======\n<<<<<<<<<\n  <<<<<<< HEAD\n|||||||\n');
    await commit(r.dir);
    expect(r.last()).toBe('Next');
  });

  it('refuses the end of a merge until the marks are gone', async () => {
    const r = repo();
    r.sh(['checkout', '-q', '-b', 'side']);
    r.stage('a.txt', 'side\n');
    r.sh(['commit', '-q', '-m', 'side']);
    r.sh(['checkout', '-q', 'main']);
    r.stage('a.txt', 'main\n');
    r.sh(['commit', '-q', '-m', 'main']);
    expect(() => r.sh(['merge', '-q', 'side'])).toThrow();
    r.sh(['add', '.']);
    await expect(post(r.dir, 'merge-continue', {})).rejects.toThrow(
      'a.txt still has the marks of a conflict on line 1',
    );
    r.stage('a.txt', 'both\n');
    await post(r.dir, 'merge-continue', {});
    expect(r.last()).toContain('Merge branch');
  });
});
