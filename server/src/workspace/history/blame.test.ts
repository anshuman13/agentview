import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import type { GitBlame, GraphSearch } from '../../../../shared/protocol.js';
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

describe('blame', () => {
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
});

// Git reads `[id]` in a name as a pattern that also fits `i` and `d`.
describe('file names with brackets', () => {
  const b = tempRepo();
  const put = (file: string, text: string, subject: string) => {
    mkdirSync(path.dirname(path.join(b.dir, file)), { recursive: true });
    writeFileSync(path.join(b.dir, file), text);
    b.sh(['add', '-A']);
    b.sh(['commit', '-q', '-m', subject]);
  };
  const subjects = async (r: string, query: Record<string, string>) =>
    (await route<GraphSearch>(b.dir, r, query)).commits.map((c) => c.subject);
  put('src/pages/[id].ts', 'one\ntwo\nthree\n', 'Add the page');
  put('src/pages/i.ts', 'other\n', 'Add i');
  put('src/pages/[slug]/view.ts', 'view\n', 'Add the folder');
  put('src/pages/s', 'other\n', 'Add s');

  it('gives the history of that file or folder only', async () => {
    expect(await subjects('log', { path: 'src/pages/[id].ts' })).toEqual(['Add the page']);
    expect(await subjects('log', { path: 'src/pages/[slug]' })).toEqual(['Add the folder']);
  });

  it('finds the commits of that file only', async () => {
    expect(await subjects('search', { q: 'file:[id].ts' })).toEqual(['Add the page']);
    expect(await subjects('search', { q: 'file:pages/*.ts' })).toEqual(['Add i', 'Add the page']);
  });

  it('follows a rename', async () => {
    b.sh(['mv', 'src/pages/[id].ts', 'src/pages/[user].ts']);
    b.sh(['commit', '-q', '-m', 'Rename the page']);
    put('src/pages/u.ts', 'other\n', 'Add u');
    expect(await subjects('log', { path: 'src/pages/[user].ts' })).toEqual(['Rename the page', 'Add the page']);
  });
});
