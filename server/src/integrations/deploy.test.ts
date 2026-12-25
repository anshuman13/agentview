import { describe, expect, it } from 'bun:test';
import type { DeployRecord } from '../../../shared/protocol.js';
import { summarize } from './deploy.js';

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
    const env = summarize('shop/prod:no', 'shop', true, [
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

  it('never offers a version that was taken back', () => {
    const at = (id: number, sha: string, state = 'inactive') => ({ ...d(id, sha, state), at: `day ${id}` });
    const offer = (...newestFirst: DeployRecord[]) => {
      const { rollbackTo, skipped } = summarize('test', 'shop', false, newestFirst);
      return { to: rollbackTo?.at, skipped };
    };
    // A, then B, then back to A: B is the one that was just taken away.
    expect(offer(at(3, 'a', 'success'), at(2, 'b'), at(1, 'a'))).toEqual({ to: undefined, skipped: [] });
    // The version before both is still there to go to.
    expect(offer(at(4, 'a', 'success'), at(3, 'b'), at(2, 'a'), at(1, 'z'))).toEqual({
      to: 'day 1',
      skipped: ['day 3'],
    });
    // A new version after that goes back to A, by the day A first went out.
    expect(offer(at(4, 'c', 'success'), at(3, 'a'), at(2, 'b'), at(1, 'a'))).toEqual({
      to: 'day 1',
      skipped: ['day 2'],
    });
    // Sent again on purpose, B counts again.
    expect(offer(at(5, 'c', 'success'), at(4, 'b'), at(3, 'a'), at(2, 'b'), at(1, 'a'))).toEqual({
      to: 'day 4',
      skipped: [],
    });
    // The same version twice, and one that failed, take nothing back.
    expect(offer(at(4, 'b', 'success'), at(3, 'b'), at(2, 'x', 'failure'), at(1, 'a'))).toEqual({
      to: 'day 1',
      skipped: [],
    });
  });

  it('has no rollback without an earlier success', () => {
    const env = summarize('staging:no', 'shop', false, [d(2, 'b', 'success'), d(1, 'a', 'failure')]);
    expect(env.rollbackTo).toBeNull();
  });
});
