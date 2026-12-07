import { afterAll, describe, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../testing';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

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
