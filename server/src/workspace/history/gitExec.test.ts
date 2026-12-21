import { describe, expect, it } from 'bun:test';
import type { GitRun } from '../../../../shared/protocol.js';
import { chmodSync, existsSync } from 'node:fs';
import { git, gitOutput, stopGit, writeGit } from './gitExec.js';
import { historyRoute } from './route.js';
import { post, route, tempRepo, write } from './testRepo.js';

describe('git output', () => {
  it('keeps a failed checkout after 300 reads', async () => {
    const { dir, sh } = tempRepo();
    write(dir, 'a.txt', 'a\n');
    sh(['add', '.']);
    sh(['commit', '-qm', 'first']);
    await expect(post(dir, 'checkout', { ref: 'no-such-branch' })).rejects.toThrow();
    for (let i = 0; i < 10; i++) await Promise.all(Array.from({ length: 30 }, () => git(dir, ['rev-parse', 'HEAD'])));
    const { runs } = await route<{ runs: GitRun[] }>(dir, 'output');
    expect(runs.find((r) => r.args[0] === 'checkout')).toMatchObject({ write: true, code: 128 });
    expect(runs.filter((r) => !r.write)).toHaveLength(200);
    expect(runs[0].args).toEqual(['rev-parse', 'HEAD']);
  });

  it('stops a commit held by a slow hook and leaves the index alone', async () => {
    const { dir, sh } = tempRepo();
    write(dir, 'a.txt', 'a\n');
    write(dir, '.git/hooks/pre-commit', '#!/bin/sh\necho waiting\nsleep 30\n');
    chmodSync(`${dir}/.git/hooks/pre-commit`, 0o755);
    sh(['add', 'a.txt']);
    const before = sh(['ls-files', '-s']);
    const commit = writeGit(dir, ['commit', '-qm', 'first']);
    const running = () => gitOutput(dir).runs.find((r) => r.args[0] === 'commit') as GitRun;
    for (let i = 0; i < 50 && !`${running().stdout}`.includes('waiting'); i++) await Bun.sleep(20);
    const t = Date.now();
    await historyRoute(dir, 'output/stop', new URLSearchParams({ id: String(running().id) }), {});
    await expect(commit).rejects.toThrow('git commit was stopped');
    expect(Date.now() - t).toBeLessThan(2000);
    expect(running().running).toBeUndefined();
    expect(running().stderr).toContain('stopped');
    expect(sh(['ls-files', '-s'])).toBe(before);
    expect(() => stopGit(dir, running().id)).toThrow('not running');
  });
});

describe('remove-lock', () => {
  it('removes a stale index.lock, and keeps it while a write runs', async () => {
    const { dir, sh } = tempRepo();
    write(dir, 'a.txt', 'a\n');
    write(dir, '.git/index.lock', '');
    expect(() => sh(['add', 'a.txt'])).toThrow(/index\.lock/);
    expect(await post<object>(dir, 'remove-lock', {})).toEqual({ ok: true, path: `${dir}/.git/index.lock` });
    sh(['add', 'a.txt']);
    await expect(post(dir, 'remove-lock', {})).rejects.toThrow('no index.lock');

    write(dir, '.git/hooks/pre-commit', '#!/bin/sh\necho waiting\nsleep 30\n');
    chmodSync(`${dir}/.git/hooks/pre-commit`, 0o755);
    const commit = writeGit(dir, ['commit', '-qm', 'first']);
    const running = () => gitOutput(dir).runs.find((r) => r.args[0] === 'commit') as GitRun;
    for (let i = 0; i < 50 && !`${running().stdout}`.includes('waiting'); i++) await Bun.sleep(20);
    write(dir, '.git/index.lock', '');
    await expect(post(dir, 'remove-lock', {})).rejects.toThrow('still running');
    expect(existsSync(`${dir}/.git/index.lock`)).toBe(true);
    stopGit(dir, running().id);
    await expect(commit).rejects.toThrow('stopped');
  });
});
