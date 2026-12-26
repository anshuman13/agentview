import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';

const calls: string[][] = [];
const pr = (number: number, updatedAt = '2026-10-23T10:00:00Z') => ({
  number,
  title: `PR ${number}`,
  author: { login: 'me' },
  headRefName: 'b',
  isDraft: false,
  reviewDecision: '',
  statusCheckRollup: [],
  updatedAt,
  url: '',
  additions: 1,
  deletions: 0,
});
let listed = [pr(1), pr(2)];
const READ = 'a'.repeat(40);
let head = READ;
// Runs when gh is asked to approve or merge.
let onAct: () => void = () => undefined;

const realExec = await import('../../../shared/node/exec.js').then((m) => ({ ...m }));
// Bun keeps a module mock for every later test file, so the real module goes back after this one.
const realModule = { ...(await import('../../../shared/node/exec.js')) };
afterAll(() => vi.mock('../../../shared/node/exec.js', () => realModule));
vi.mock('../../../shared/node/exec.js', () => ({
  ...realExec,
  exec: async (_cmd: string, args: string[]) => {
    calls.push(args);
    if (args[0] === 'api' || args[1] === 'merge') onAct();
    const out =
      args[1] === 'list'
        ? args.includes('user-review-requested:@me')
          ? [listed[0]]
          : listed
        : args[1] === 'view'
          ? { headRefOid: head, body: 'b', reviews: [], comments: [], files: [], commits: [], statusCheckRollup: [] }
          : 'diff --git a/x b/x';
    return { stdout: typeof out === 'string' ? out : JSON.stringify(out), stderr: '' };
  },
}));

const { fixPrompt, github: route, listPrs, repoKey } = await import('./github.js');
const github = (cwd: string, method: string, url: URL, body: () => Promise<string>) =>
  route(cwd, method, url, body, async (_, n) => `/own/${n}`);
const tick = () => new Promise((r) => setTimeout(r, 0));
const listCalls = () => calls.filter((a) => a[1] === 'list').length;
const viewCalls = () => calls.filter((a) => a[1] === 'view').length;

describe('listPrs', () => {
  beforeEach(() => {
    calls.length = 0;
    vi.useRealTimers();
  });

  it('serves the last list at once and refreshes behind it when old', async () => {
    const cwd = `/repo-${Math.random()}`;
    const first = await listPrs(cwd);
    expect(first.map((p) => p.number)).toEqual([1, 2]);
    // Each PR names its repository, so a client matches it only with a chat in the same repo.
    expect(first.map((p) => p.repo)).toEqual([repoKey(cwd), repoKey(cwd)]);
    expect(listCalls()).toBe(3);
    await listPrs(cwd);
    expect(listCalls()).toBe(3);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    listed = [pr(3), pr(1), pr(2)];
    const stale = await listPrs(cwd);
    expect(stale.map((p) => p.number)).toEqual([1, 2]);
    await tick();
    expect(listCalls()).toBe(6);
    expect((await listPrs(cwd)).map((p) => p.number)).toEqual([3, 1, 2]);
    vi.restoreAllMocks();
  });

  it('shares one refresh between callers and caches detail by updatedAt', async () => {
    const cwd = `/repo-${Math.random()}`;
    await Promise.all([listPrs(cwd, true), listPrs(cwd, true)]);
    expect(listCalls()).toBe(3);
    expect(viewCalls()).toBe(0);
    await github(cwd, 'GET', new URL('http://x/api/gh/prs'), async () => '');
    await tick();
    const prefetched = viewCalls();
    expect(prefetched).toBe(1);
    const url = new URL(`http://x/api/gh/pr/${listed[0].number}`);
    await github(cwd, 'GET', url, async () => '');
    expect(viewCalls()).toBe(prefetched);
    listed = listed.map((p) => (p.number === listed[0].number ? { ...p, updatedAt: '2026-10-23T11:00:00Z' } : p));
    await github(cwd, 'GET', new URL('http://x/api/gh/prs?fresh'), async () => '');
    await tick();
    expect(viewCalls()).toBe(prefetched + 1);
  });
});

describe('approve and merge', () => {
  const post = (action: string, body: object) =>
    github(`/repo-${Math.random()}`, 'POST', new URL(`http://x/api/gh/pr/1/${action}`), async () =>
      JSON.stringify(body),
    );
  const acted = () => calls.filter((a) => a[0] === 'api' || a[1] === 'merge');
  const both = [
    ['review', { event: 'approve', body: 'ok' }, 'approved'],
    ['merge', { method: 'squash' }, 'merged'],
  ] as const;

  beforeEach(() => {
    calls.length = 0;
    head = READ;
    onAct = () => undefined;
  });

  it('sends the commit that was read', async () => {
    for (const [action, body] of both) await post(action, { ...body, sha: READ });
    expect(acted()[0]).toEqual(expect.arrayContaining(['event=APPROVE', `commit_id=${READ}`, 'body=ok']));
    expect(acted()[1]).toEqual(['pr', 'merge', '1', '--squash', '--match-head-commit', READ]);
  });

  it.each(both)('refuses %s when a commit came after reading', async (action, body, done) => {
    head = 'b'.repeat(40);
    await expect(post(action, { ...body, sha: READ })).rejects.toThrow(
      `Nothing was ${done}: there are commits you have not read`,
    );
    expect(acted()).toEqual([]);
  });

  it('says the same when the commit comes while GitHub is asked to merge', async () => {
    onAct = () => {
      head = 'b'.repeat(40);
      throw new Error('Head branch was modified');
    };
    await expect(post('merge', { sha: READ })).rejects.toThrow('there are commits you have not read');
  });

  it('refuses an app that does not say what was read', async () => {
    for (const [action, body] of both) await expect(post(action, body)).rejects.toThrow('Update the app');
    expect(acted()).toEqual([]);
  });

  it('reads the diff again when it may be older than the commit it names', async () => {
    const cwd = `/repo-${Math.random()}`;
    const r = await github(cwd, 'GET', new URL('http://x/api/gh/pr/1'), async () => '');
    expect(r).toMatchObject({ sha: READ });
    expect(calls.map((a) => a[1])).toEqual(['view', 'diff', 'diff']);
  });

  it('opens the branch in a folder of its own, and a fix too when the branch is in none', async () => {
    expect(await post('open', {})).toMatchObject({ cwd: '/own/1' });
    expect(await post('fix', { name: 'lint' })).toMatchObject({ cwd: '/own/1' });
  });

  it('has no action that checks a branch out in the folder of a chat', async () => {
    await expect(post('checkout', {})).rejects.toThrow('Unknown GitHub route');
    expect(calls).toEqual([]);
  });
});

describe('fixPrompt', () => {
  const pr = { number: 7, title: 'Add x', branch: 'feat/x' };
  const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');

  it('holds the check, the last 80 log lines and the do-not-push instruction', () => {
    const text = fixPrompt(pr, 'lint', `${lines}\n\n`);
    expect(text).toContain('"lint"');
    expect(text).toContain('line 199');
    expect(text).toContain('line 120');
    expect(text).not.toContain('line 119');
    expect(text).toContain('run the checks. Do not push.');
  });
});

describe('repoKey', () => {
  it('gives a git worktree the key of its main checkout', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'repokey-'));
    mkdirSync(path.join(root, 'main/.git/worktrees/wt'), { recursive: true });
    writeFileSync(path.join(root, 'main/.git/worktrees/wt/commondir'), '../..\n');
    mkdirSync(path.join(root, 'wt'));
    writeFileSync(path.join(root, 'wt/.git'), `gitdir: ${path.join(root, 'main/.git/worktrees/wt')}\n`);
    expect([repoKey(path.join(root, 'wt')), repoKey(path.join(root, 'main')), repoKey('/nope')]).toEqual([
      path.join(root, 'main'),
      path.join(root, 'main'),
      '/nope',
    ]);
    rmSync(root, { recursive: true, force: true });
  });
});
