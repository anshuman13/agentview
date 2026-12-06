import { describe, expect, it } from 'bun:test';
import { stubGlobal } from '../../../../testing';

let answer: () => Promise<Response>;
stubGlobal('fetch', () => answer());

const { git, refresh } = await import('./gitStatus');

describe('git status refresh', () => {
  it('drops the last status and shows an error when the request throws', async () => {
    const status = { branch: 'main', files: [{ path: 'a.ts' }] };
    answer = () => Promise.resolve(new Response(JSON.stringify(status)));
    await refresh();
    expect(git.get().status?.files.length).toBe(1);
    answer = () => Promise.reject(new TypeError('Load failed'));
    await refresh();
    expect(git.get()).toEqual({ status: null, error: 'Load failed' });
  });
});
