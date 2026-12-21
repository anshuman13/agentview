import { afterAll, describe, expect, it, vi } from 'bun:test';
import type { DeployJob, DeployRecord } from '../../../shared/protocol.js';
import { advanceTimersByTimeAsync } from '../../../testing.js';

const execMock = vi.fn();
// Bun keeps a module mock for every later test file, so the real module goes back after this one.
const realModule = { ...(await import('../../../shared/node/exec.js')) };
afterAll(() => vi.mock('../../../shared/node/exec.js', () => realModule));
vi.mock('../../../shared/node/exec.js', () => ({ exec: (...args: unknown[]) => execMock(...args) }));
const { follow, summarize } = await import('./deploy.js');

describe('summarize', () => {
  const d = (id: number, sha: string, state: string): DeployRecord => ({
    id,
    sha,
    ref: '',
    state,
    description: '',
    at: '',
    by: '',
    url: '',
  });

  it('finds the deployed sha and the rollback target', () => {
    const env = summarize('precio/prod:no', 'precio', true, [
      d(4, 'd', 'failure'),
      d(3, 'c', 'success'),
      d(2, 'c', 'inactive'),
      d(1, 'b', 'inactive'),
    ]);
    expect(env.label).toBe('prod:no');
    expect(env.latest?.id).toBe(4);
    expect(env.deployed?.id).toBe(3);
    expect(env.rollbackTo?.sha).toBe('b');
  });

  it('has no rollback without an earlier success', () => {
    const env = summarize('staging:no', 'shop', false, [d(2, 'b', 'success'), d(1, 'a', 'failure')]);
    expect(env.rollbackTo).toBeNull();
  });
});

describe('follow', () => {
  it('rejects when the status payload is not an array', async () => {
    vi.useFakeTimers();
    execMock.mockResolvedValue({ stdout: '{"message":"Not Found"}' });
    const job: DeployJob = { id: 'j', lines: [], done: false, ok: false, url: '' };
    const p = follow('/tmp', 'o/r', 1, job);
    p.catch(() => undefined);
    await advanceTimersByTimeAsync(5000);
    await expect(p).rejects.toThrow('unexpected deployment status');
    vi.useRealTimers();
  });
});
