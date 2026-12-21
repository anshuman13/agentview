import { afterEach, describe, expect, it, vi } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../testing';

const doc = {
  documentElement: { dataset: {}, style: {} },
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {},
};
stubGlobal('document', doc);
stubGlobal('window', {
  matchMedia: () => ({ matches: false }),
  addEventListener: () => {},
  removeEventListener: () => {},
});
stubGlobal('matchMedia', () => ({ matches: false }));
stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
stubGlobal('location', { search: '', hash: '' });
const { postRunApprove, postRunDiscard, postRunRevise } = await import('../sessionApi');

describe('review requests', () => {
  afterEach(() => unstubAllGlobals());

  it('posts each decision once to its own route', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, url: 'u' }) }));
    stubGlobal('fetch', fetch);
    await postRunApprove('r 1');
    await postRunRevise('r1', 'Rename it');
    await postRunDiscard('r1');
    const calls = fetch.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([url, init]) => `${init.method} ${url.replace(/&chat=.*/, '')}`)).toEqual([
      'POST /api/runs/approve?run=r%201',
      'POST /api/runs/revise?run=r1',
      'POST /api/runs/discard?run=r1',
    ]);
    expect(calls[1][1].body).toBe('{"text":"Rename it"}');
  });
});
