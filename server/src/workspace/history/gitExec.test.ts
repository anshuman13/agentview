import { describe, expect, it } from 'bun:test';
import { gitRoute } from '../git.js';
import type { GitRun } from '../../../../shared/protocol.js';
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
    expect(commit).toMatchObject({ code: 0, args: ['commit', '-q', '-m', 'first'] });
    expect(commit?.running).toBeUndefined();
    expect(checkout?.code).not.toBe(0);
    expect(checkout?.stderr).toContain('no-such-branch');
    expect(runs.indexOf(checkout as GitRun)).toBeLessThan(runs.indexOf(commit as GitRun));
    expect(runs.every((r) => typeof r.ms === 'number')).toBe(true);
  });
});
