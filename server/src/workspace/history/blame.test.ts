import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import type { GitBlame, GraphSearch } from '../../../../shared/protocol.js';
import { UNCOMMITTED } from './blame.js';
import { route, tempRepo } from './testRepo.js';

// a.txt: lines 1-3 by t, line 2 changed by Alice with a two-line message; then moved to src/b.txt and line 4 added.
const r = tempRepo();
const write = (file: string, text: string) => writeFileSync(path.join(r.dir, file), text);
write('a.txt', '1\n2\n3\n');
r.sh(['add', '.']);
r.sh(['commit', '-q', '-m', 'init']);
write('a.txt', '1\ntwo\n3\n');
r.sh(['commit', '-q', '-am', 'Change two\n\nWhy it changed.'], 'Alice <alice@x>');
write('other.txt', 'x\n');
r.sh(['add', '.']);
r.sh(['commit', '-q', '-m', 'Unrelated']);
mkdirSync(path.join(r.dir, 'src'));
renameSync(path.join(r.dir, 'a.txt'), path.join(r.dir, 'src/b.txt'));
r.sh(['add', '-A']);
r.sh(['commit', '-q', '-m', 'Move']);
write('src/b.txt', '1\ntwo\n3\n4\n');
r.sh(['commit', '-q', '-am', 'Add four']);

const subjects = async (q: Record<string, string>) =>
  (await route<GraphSearch>(r.dir, 'log', q)).commits.map((c) => c.subject);

describe('blame', () => {
  it('gives line runs per commit with full messages and uncommitted lines', async () => {
    write('src/b.txt', '1\ntwo\n3\n4\nnew\n');
    const b = await route<GitBlame>(r.dir, 'blame', { path: 'src/b.txt' });
    const by = (h: string) => b.commits[h];
    expect(b.hunks.map((h) => [by(h.hash).subject || by(h.hash).author, h.start, h.count])).toEqual([
      ['init', 1, 1],
      ['Change two', 2, 1],
      ['init', 3, 1],
      ['Add four', 4, 1],
      ['Not Committed Yet', 5, 1],
    ]);
    const alice = by(b.hunks[1].hash);
    expect(alice).toMatchObject({ author: 'Alice', email: 'alice@x', message: 'Change two\n\nWhy it changed.' });
    expect(alice.at).toBeGreaterThan(1_700_000_000_000);
    expect(alice).toMatchObject({ path: 'a.txt', from: 'a.txt' });
    expect(by(b.hunks[0].hash)).toMatchObject({ path: 'a.txt' });
    expect(by(b.hunks[0].hash).base).toBeUndefined();
    const four = by(b.hunks[3].hash);
    expect(four).toMatchObject({ path: 'src/b.txt', from: 'src/b.txt' });
    expect(four.base).toBe(r.sh(['rev-parse', 'HEAD~1']).trim());
    expect(b.hunks[4].hash).toBe(UNCOMMITTED);
    r.sh(['checkout', '-q', '--', 'src/b.txt']);
  });

  it('gives each run its line number in the commit and the origin URL', async () => {
    write('src/b.txt', '0\n1\ntwo\n3\n4\n');
    const before = await route<GitBlame>(r.dir, 'blame', { path: 'src/b.txt' });
    expect(before.hunks.map((h) => [h.start, h.orig])).toEqual([
      [1, 1],
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
    ]);
    expect(before.origin).toBeUndefined();
    r.sh(['remote', 'add', 'origin', 'git@github.com:o/r.git']);
    expect((await route<GitBlame>(r.dir, 'blame', { path: 'src/b.txt' })).origin).toBe('git@github.com:o/r.git');
    r.sh(['remote', 'remove', 'origin']);
    r.sh(['checkout', '-q', '--', 'src/b.txt']);
  });

  it('gives no hunks for an untracked file and refuses paths outside', async () => {
    write('loose.txt', 'x\n');
    expect(await route<GitBlame>(r.dir, 'blame', { path: 'loose.txt' })).toMatchObject({ hunks: [], commits: {} });
    await expect(route(r.dir, 'blame', { path: '../x' })).rejects.toThrow('outside');
  });

  it('blames the file as it was at a revision and refuses an unknown one', async () => {
    const b = await route<GitBlame>(r.dir, 'blame', { path: 'a.txt', rev: 'HEAD~3' });
    expect(b.hunks.map((h) => [b.commits[h.hash].subject, h.start, h.count])).toEqual([
      ['init', 1, 1],
      ['Change two', 2, 1],
      ['init', 3, 1],
    ]);
    const older = await route<GitBlame>(r.dir, 'blame', { path: 'a.txt', rev: 'HEAD~4' });
    expect(older.hunks.map((h) => older.commits[h.hash].subject)).toEqual(['init']);
    await expect(route(r.dir, 'blame', { path: 'a.txt', rev: 'nope' })).rejects.toThrow('Unknown revision');
    await expect(route(r.dir, 'blame', { path: 'a.txt', rev: '--all' })).rejects.toThrow('Unknown revision');
  });
});

describe('blame ignoring revisions and whitespace', () => {
  const q = tempRepo();
  const put = (file: string, text: string) => writeFileSync(path.join(q.dir, file), text);
  const subjectsOf = async (query: Record<string, string>) => {
    const b = await route<GitBlame>(q.dir, 'blame', { path: 'c.txt', ...query });
    return b.hunks.map((h) => b.commits[h.hash].subject);
  };
  put('c.txt', 'a\nb\n');
  q.sh(['add', '.']);
  q.sh(['commit', '-q', '-m', 'init']);
  put('c.txt', 'A\nb\n');
  q.sh(['commit', '-q', '-am', 'Reformat']);
  put('c.txt', 'A\n  b\n');
  q.sh(['commit', '-q', '-am', 'Indent']);

  it('skips the commits listed in .git-blame-ignore-revs', async () => {
    expect(await subjectsOf({})).toEqual(['Reformat', 'Indent']);
    put('.git-blame-ignore-revs', `# bulk\n${q.sh(['rev-parse', 'HEAD~1']).trim()}\n`);
    expect(await subjectsOf({})).toEqual(['init', 'Indent']);
    put('empty.txt', '');
    q.sh(['config', 'blame.ignoreRevsFile', 'empty.txt']);
    expect(await subjectsOf({})).toEqual(['Reformat', 'Indent']);
    q.sh(['config', '--unset', 'blame.ignoreRevsFile']);
    rmSync(path.join(q.dir, '.git-blame-ignore-revs'));
  });

  it('skips whitespace-only changes with ws=0', async () => {
    expect(await subjectsOf({ ws: '0' })).toEqual(['Reformat', 'init']);
  });
});

describe('file and line history', () => {
  it('follows a file through a rename', async () => {
    expect(await subjects({ path: 'src/b.txt' })).toEqual(['Add four', 'Move', 'Change two', 'init']);
    expect(await subjects({ path: 'src/b.txt', limit: '2', skip: '1' })).toEqual(['Move', 'Change two']);
  });

  it('lists the commits touching any file below a folder', async () => {
    expect(await subjects({ path: 'src' })).toEqual(['Add four', 'Move']);
  });

  it('lists only the commits that touched a line range', async () => {
    expect(await subjects({ path: 'src/b.txt', lines: '2,2' })).toEqual(['Change two', 'init']);
    expect(await subjects({ path: 'src/b.txt', lines: '4,4' })).toEqual(['Add four']);
    await expect(route(r.dir, 'log', { path: 'src/b.txt', lines: '2' })).rejects.toThrow('start,end');
  });

  it('leaves log without a path to the commits-since route', () => {
    expect(route(r.dir, 'log', { since: '0' })).toBeUndefined();
  });
});
