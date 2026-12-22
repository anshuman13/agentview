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

  it('has no rollback without an earlier success', () => {
    const env = summarize('staging:no', 'shop', false, [d(2, 'b', 'success'), d(1, 'a', 'failure')]);
    expect(env.rollbackTo).toBeNull();
  });
});
