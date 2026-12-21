import { describe, expect, it, vi } from 'bun:test';
import { assistantRoute, hubGet, hubRows } from './assistant.js';
import { stubGlobal, unstubAllGlobals } from '../../../testing.js';

const change = (id: string, deleted = false) => ({
  table: 'items',
  id,
  profile: 'work' as const,
  deleted,
  updated_at: 1,
  fields: { title: id },
});

describe('hubRows', () => {
  it('starts the mirror over when a different hub answers', async () => {
    const pages: Record<string, object> = {
      'A 0': { hub: 'A', version: 50, hasMore: false, changes: [change('old')] },
      'B 50': { hub: 'B', version: 80, hasMore: false, changes: [change('late')] },
      'B 0': { hub: 'B', version: 80, hasMore: false, changes: [change('early'), change('late')] },
    };
    let hub = 'A';
    stubGlobal(
      'fetch',
      vi.fn(async (url: string) => Response.json(pages[`${hub} ${new URL(url).searchParams.get('since')}`])),
    );
    expect((await hubRows('items')).map((r) => r.id)).toEqual(['old']);
    hub = 'B';
    expect((await hubRows('items')).map((r) => r.id).sort()).toEqual(['early', 'late']);
    unstubAllGlobals();
  });

  it('stops when a page with more to come does not advance', async () => {
    let calls = 0;
    stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (++calls > 20) return new Response('loop', { status: 500 });
        return Response.json({
          hub: 'B',
          version: Number(new URL(url).searchParams.get('since')),
          hasMore: true,
          changes: [],
        });
      }),
    );
    const result = await hubRows('items').catch((err: Error) => err.message);
    unstubAllGlobals();
    expect(result).toBe('Hub did not advance the sync version');
  });
});

describe('hub lock', () => {
  const busyOnce = (ok: () => Response) => {
    let calls = 0;
    stubGlobal(
      'fetch',
      vi.fn(async () => (++calls === 1 ? Response.json({ error: 'database busy' }, { status: 503 }) : ok())),
    );
    return () => calls;
  };

  it('retries a pull after a 503', async () => {
    const calls = busyOnce(() => Response.json({ hub: 'B', version: 9000, hasMore: false, changes: [change('busy')] }));
    const ids = await hubRows('items')
      .then((r) => r.map((x) => x.id))
      .catch((err: Error) => err.message);
    unstubAllGlobals();
    expect(ids).toContain('busy');
    expect(calls()).toBe(2);
  });

  it('gives up after a bounded number of 503 replies', async () => {
    let calls = 0;
    stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return Response.json({ error: 'database busy' }, { status: 503 });
      }),
    );
    const result = await hubGet('/debug').catch((err: Error) => err.message);
    unstubAllGlobals();
    expect(result).toBe('database busy');
    expect(calls).toBeLessThan(6);
  });
});

describe('assistantRoute', () => {
  it('returns 404 without fetching for an unknown route or method', async () => {
    const fetchMock = vi.fn();
    stubGlobal('fetch', fetchMock);
    const unknown = await assistantRoute('GET', new URL('http://x/api/assistant/nope'), async () => '');
    const wrongMethod = await assistantRoute('GET', new URL('http://x/api/assistant/sync'), async () => '');
    unstubAllGlobals();
    expect(unknown.status).toBe(404);
    expect(wrongMethod.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
