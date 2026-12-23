import { gitEnv } from '../../../testing.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { gitRoute, gitStatus, parseStatus } from './git.js';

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
