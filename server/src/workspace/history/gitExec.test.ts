import { describe, expect, it } from 'bun:test';
import { gitRoute } from '../git.js';
import type { GitRun } from '../../../../shared/protocol.js';
import { git } from './gitExec.js';
import { post, route, tempRepo, write } from './testRepo.js';

describe('git output', () => {
  it('logs a commit and a failing checkout with exit codes and output', async () => {
    const { dir, sh } = tempRepo();
    write(dir, 'a.txt', 'a\n');
    sh(['add', '.']);
    await gitRoute(dir, 'commit', new URLSearchParams(), { message: 'first' });
    await expect(post(dir, 'checkout', { ref: 'no-such-branch' })).rejects.toThrow();
    const { runs } = await route<{ runs: GitRun[] }>(dir, 'output');
    const commit = runs.find((r) => r.args[0] === 'commit');
    const checkout = runs.find((r) => r.args[0] === 'checkout');
    expect(commit).toMatchObject({ code: 0, args: ['commit', '-q', '-m', 'first'], write: true });
    expect(commit?.running).toBeUndefined();
    expect(checkout?.code).not.toBe(0);
    expect(checkout?.stderr).toContain('no-such-branch');
    expect(runs.indexOf(checkout as GitRun)).toBeLessThan(runs.indexOf(commit as GitRun));
    expect(runs.every((r) => typeof r.ms === 'number')).toBe(true);
  });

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
});
