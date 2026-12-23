import { gitEnv } from '../../../testing.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { gitRoute, gitStatus, parseStatus } from './git.js';
import { compareRefs } from './history/graph.js';

const repo = mkdtempSync(path.join(os.tmpdir(), 'agentview-git-'));
const sh = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: gitEnv() });
sh('init', '-q', '-b', 'main');
sh('config', 'user.email', 't@t');
sh('config', 'user.name', 't');
writeFileSync(path.join(repo, 'a.txt'), 'a\n');
writeFileSync(path.join(repo, 'gone.txt'), 'g\n');
sh('add', '.');
sh('commit', '-q', '-m', 'init');
afterAll(() => rmSync(repo, { recursive: true, force: true }));

const route = (r: string, body: Record<string, unknown> | null = null, q = '') =>
  gitRoute(repo, r, new URLSearchParams(q), body);

describe('parseStatus', () => {
  it('reads branch, ahead/behind, renames and both index and worktree changes', () => {
    const out = [
      '# branch.oid abc',
      '# branch.head main',
      '# branch.ab +2 -1',
      '1 MM N... 100644 100644 100644 a b src/x y.ts',
      '2 R. N... 100644 100644 100644 a b R100 new.ts',
      'old.ts',
      '? src/new.ts',
      'u UU N... 100644 100644 100644 100644 a b c src/both.ts',
      '',
    ].join('\0');
    expect(parseStatus(out, 'src/')).toEqual({
      branch: 'main',
      head: 'abc',
      ahead: 2,
      behind: 1,
      files: [
        { path: 'x y.ts', status: 'M', staged: true },
        { path: 'x y.ts', status: 'M', staged: false },
        { path: 'new.ts', status: '?', staged: false },
        { path: 'both.ts', status: 'M', staged: false, conflict: true },
      ],
      hashes: { 's:x y.ts': 'b' },
      outside: { staged: ['../new.ts'], conflicts: [] },
    });
  });
});

describe('gitRoute', () => {
  it('rejects paths outside the folder and mutations without a body', async () => {
    await expect(route('stage', { paths: ['../x'] })).rejects.toThrow('outside');
    await expect(route('revert', { paths: ['../x'] })).rejects.toThrow('outside');
    await expect(route('revert', { paths: [] })).rejects.toThrow('No paths');
    await expect(route('stage')).rejects.toThrow('POST');
    await expect(route('commit', { message: ' ' })).rejects.toThrow('empty');
  });
});

describe('a file whose name reads as a pattern', () => {
  const file = (name: string) => path.join(repo, name);
  const lines = () =>
    sh('status', '--porcelain')
      .toString()
      .split('\n')
      .filter((l) => l.includes('.ts'));

  it('is staged, unstaged, reverted and discarded alone', async () => {
    for (const f of ['[id].ts', 'i.ts']) writeFileSync(file(f), 'old\n');
    sh('add', '.');
    sh('commit', '-q', '-m', 'pages');
    for (const f of ['[id].ts', 'i.ts']) writeFileSync(file(f), 'mine\n');
    await route('stage', { paths: ['[id].ts'] });
    expect(lines()).toEqual(['M  [id].ts', ' M i.ts']);
    sh('add', 'i.ts');
    await route('unstage', { paths: ['[id].ts'] });
    expect(lines()).toEqual([' M [id].ts', 'M  i.ts']);
    sh('reset', '-q');
    await route('discard', { paths: ['[id].ts'] });
    expect(lines()).toEqual([' M i.ts']);
    writeFileSync(file('[id].ts'), 'mine\n');
    await route('revert', { paths: ['[id].ts'] });
    expect(readFileSync(file('i.ts'), 'utf8')).toBe('mine\n');
    for (const f of ['[new].ts', 'n.ts']) writeFileSync(file(f), 'new\n');
    await route('discard', { paths: ['[new].ts'] });
    expect(lines()).toEqual([' M i.ts', '?? n.ts']);
  });
});

describe('a chat in a subfolder', () => {
  const top = mkdtempSync(path.join(os.tmpdir(), 'agentview-git-sub-'));
  const sub = path.join(top, 'sub');
  const run = (...args: string[]) => execFileSync('git', args, { cwd: top, env: gitEnv() }).toString();
  const write = (name: string, text: string) => writeFileSync(path.join(top, name), text);
  const lines = (word: string) => Array.from({ length: 20 }, (_, i) => `${word} ${i}\n`).join('');
  const ask = (cwd: string, r: string, q = '', body: Record<string, unknown> | null = null) =>
    gitRoute(cwd, r, new URLSearchParams(q), body) as Promise<{
      files: { path: string; additions: number; deletions: number }[];
      diff: string;
    }>;
  const names = (r: { files: { path: string }[] }) => r.files.map((f) => f.path).sort();
  afterAll(() => rmSync(top, { recursive: true, force: true }));

  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 't@t');
  run('config', 'user.name', 't');
  mkdirSync(sub);
  write('top.ts', lines('top'));
  write('sub/blå.ts', 'old\n');
  write('sub/a.ts', lines('a'));
  run('add', '.');
  run('commit', '-q', '-m', 'init');
  run('checkout', '-q', '-b', 'work');
  write('top.ts', `${lines('top')}more\n`);
  write('sub/blå.ts', 'new\n');
  run('mv', 'sub/a.ts', 'sub/b.ts');
  write('sub/b.ts', `${lines('a')}more\n`);
  run('commit', '-q', '-am', 'work');

  const inSub = [
    { path: 'b.ts', additions: 1, deletions: 0 },
    { path: 'blå.ts', additions: 1, deletions: 1 },
  ];

  it('gets the names of a branch and of two commits from its folder, as they are on disk', async () => {
    const compare = await compareRefs(sub, new URLSearchParams('a=main&b=work'));
    for (const r of [await ask(sub, 'branch', 'base=main'), compare]) {
      expect(r.files).toEqual(inSub);
      expect(r.diff).toContain('diff --git a/blå.ts b/blå.ts');
      expect(r.diff).toContain('rename from a.ts\nrename to b.ts');
      expect(r.diff).not.toContain('top.ts');
    }
  });

  it('gets the names from the root in a chat there', async () => {
    const r = await ask(top, 'branch', 'base=main');
    expect(names(r)).toEqual(['sub/b.ts', 'sub/blå.ts', 'top.ts']);
    expect(r.diff).toContain('diff --git a/sub/blå.ts b/sub/blå.ts');
  });

  it('gets the names of uncommitted work, and reverts by them', async () => {
    write('top.ts', 'mine\n');
    write('sub/blå.ts', 'mine\n');
    write('sub/ny ø.ts', 'loose\n');
    const r = await ask(sub, 'branch', 'scope=uncommitted');
    expect(names(r)).toEqual(['blå.ts', 'ny ø.ts']);
    expect(r.diff).toContain('diff --git a/blå.ts b/blå.ts');
    await ask(sub, 'revert', '', { paths: names(r) });
    expect(run('status', '--porcelain')).toBe(' M top.ts\n');
    run('checkout', '-q', '.');
  });

  it('brings the old file back when a staged rename is reverted, also from outside the folder', async () => {
    run('mv', 'sub/b.ts', 'sub/c.ts');
    await ask(sub, 'revert', '', { paths: ['c.ts'] });
    expect(run('status', '--porcelain')).toBe('');
    run('mv', 'top.ts', 'sub/top.ts');
    await ask(sub, 'revert', '', { paths: ['top.ts'] });
    expect(run('status', '--porcelain')).toBe('');
    run('mv', 'top.ts', 'moved.ts');
    await ask(top, 'revert', '', { paths: ['moved.ts'] });
    expect(run('status', '--porcelain')).toBe('');
  });

  it('reverts a file whose name starts like a pathspec rule', async () => {
    write('sub/:b.ts', 'old\n');
    run('--literal-pathspecs', 'add', 'sub/:b.ts');
    run('commit', '-q', '-m', 'colon');
    write('sub/:b.ts', 'mine\n');
    await ask(sub, 'revert', '', { paths: [':b.ts'] });
    expect(run('status', '--porcelain')).toBe('');
  });
});

describe('what is staged or in conflict outside the folder', () => {
  const top = mkdtempSync(path.join(os.tmpdir(), 'agentview-git-outside-'));
  const sub = path.join(top, 'sub');
  const run = (...args: string[]) => execFileSync('git', args, { cwd: top, env: gitEnv(), stdio: 'pipe' }).toString();
  const write = (name: string, text: string) => writeFileSync(path.join(top, name), text);
  afterAll(() => rmSync(top, { recursive: true, force: true }));
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 't@t');
  run('config', 'user.name', 't');
  mkdirSync(sub);
  for (const f of ['a.ts', 'b.ts', 'sub/a.ts']) write(f, 'old\n');
  run('add', '.');
  run('commit', '-q', '-m', 'init');

  it('is named from the folder, and left out when there is none', async () => {
    write('b.ts', 'loose\n');
    write('sub/a.ts', 'mine\n');
    run('add', 'sub/a.ts');
    expect(await gitStatus(sub)).not.toHaveProperty('outside');
    run('add', 'b.ts');
    const status = await gitStatus(sub);
    expect(status.outside).toEqual({ staged: ['../b.ts'], conflicts: [] });
    expect(status.files).toEqual([{ path: 'a.ts', status: 'M', staged: true }]);
    expect(await gitStatus(top)).not.toHaveProperty('outside');
    run('reset', '-q', '--hard');
  });

  it('names the conflicts of a stopped merge', async () => {
    run('checkout', '-q', '-b', 'theirs');
    write('a.ts', 'theirs\n');
    run('commit', '-q', '-am', 'theirs');
    run('checkout', '-q', 'main');
    write('a.ts', 'mine\n');
    run('commit', '-q', '-am', 'mine');
    expect(() => run('merge', 'theirs')).toThrow();
    const status = await gitStatus(sub);
    expect(status.outside).toEqual({ staged: [], conflicts: ['../a.ts'] });
    expect(status.files).toEqual([]);
    const root = await gitStatus(top);
    expect(root).not.toHaveProperty('outside');
    expect(root.files).toEqual([{ path: 'a.ts', status: 'M', staged: false, conflict: true }]);
  });
});

describe('gitStatus', () => {
  it('shares one next run among calls made while one runs, and that run sees later edits', async () => {
    const first = gitStatus(repo);
    writeFileSync(path.join(repo, 'later.txt'), 'x\n');
    const [second, third] = [gitStatus(repo), gitStatus(repo)];
    expect(second).toBe(third);
    expect(second).not.toBe(first);
    expect((await second).files.some((f) => f.path === 'later.txt')).toBe(true);
    await first;
    rmSync(path.join(repo, 'later.txt'));
  });
});

describe('deny rules on Source Control writes', () => {
  const guarded = mkdtempSync(path.join(os.tmpdir(), 'agentview-git-deny-'));
  const run = (...args: string[]) => execFileSync('git', args, { cwd: guarded, env: gitEnv() });
  run('init', '-q', '-b', 'main');
  afterAll(() => rmSync(guarded, { recursive: true, force: true }));
  const deny = (file: string, rule: string) => {
    mkdirSync(path.join(guarded, '.claude'), { recursive: true });
    writeFileSync(path.join(guarded, '.claude', file), JSON.stringify({ permissions: { deny: [rule] } }));
  };

  it('refuses a denied discard and honours settings.local.json', async () => {
    deny('settings.json', 'Bash(git clean*)');
    writeFileSync(path.join(guarded, 'loose.txt'), 'x\n');
    await expect(gitRoute(guarded, 'discard', new URLSearchParams(), { paths: ['loose.txt'] })).rejects.toThrow(
      'Blocked by the deny rules: git clean*',
    );
    expect(existsSync(path.join(guarded, 'loose.txt'))).toBe(true);
    deny('settings.local.json', 'Bash(git add:*)');
    await expect(gitRoute(guarded, 'stage', new URLSearchParams(), { paths: ['loose.txt'] })).rejects.toThrow(
      'Blocked by the deny rules: git add:*',
    );
  });
});
