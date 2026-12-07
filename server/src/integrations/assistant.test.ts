import { describe, expect, it, vi } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyHubChanges,
  assistantRoute,
  hubBase,
  hubGet,
  hubPush,
  hubRows,
  hubShipped,
  learnEvents,
  type HubRow,
} from './assistant.js';
import { SETTINGS_FILE, expandHome, homeRelative } from '../settings.js';
import { stubGlobal, unstubAllGlobals } from '../../../testing.js';

const change = (id: string, deleted = false) => ({
  table: 'items',
  id,
  profile: 'work' as const,
  deleted,
  updated_at: 1,
  fields: { title: id },
});

describe('applyHubChanges', () => {
  it('removes a row once a change deletes it', () => {
    const rows = new Map<string, Map<string, HubRow>>();
    applyHubChanges(rows, [change('a'), change('b')]);
    expect(rows.get('items')?.size).toBe(2);
    applyHubChanges(rows, [change('a', true)]);
    expect([...(rows.get('items')?.keys() ?? [])]).toEqual(['work:b']);
  });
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
  it('starts the mirror over when the same hub comes back with a lower version', async () => {
    let restored = false;
    let calls = 0;
    const page = (since: string | null) => {
      if (!restored) return { hub: 'B', version: 5000, hasMore: false, changes: [change('gone')] };
      // A restored hub answers a since above its head from 0, one page of 1000 versions at a time.
      if (since === '5000' || since === '0') return { hub: 'B', version: 1000, hasMore: true, changes: [change('a')] };
      if (since === '1000') return { hub: 'B', version: 2000, hasMore: false, changes: [change('b')] };
      return { hub: 'B', version: 2000, hasMore: false, changes: [] };
    };
    stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (++calls > 20) return new Response('loop', { status: 500 });
        return Response.json(page(new URL(url).searchParams.get('since')));
      }),
    );
    await hubRows('items');
    restored = true;
    calls = 0;
    const ids = (await hubRows('items')).map((r) => r.id).sort();
    unstubAllGlobals();
    expect(ids).toEqual(['a', 'b']);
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
  // A locked hub database answers 503; the call is tried again instead of failing on the first reply.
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

  it('retries a get after a 503', async () => {
    const calls = busyOnce(() => Response.json({ ok: 1 }));
    const result = await hubGet<{ ok: number }>('/debug').catch((err: Error) => err.message);
    unstubAllGlobals();
    expect(result).toEqual({ ok: 1 });
    expect(calls()).toBe(2);
  });

  it('retries a push after a 503', async () => {
    const calls = busyOnce(() => Response.json({ hub: 'B', version: 9001, hasMore: false, changes: [] }));
    const result = await hubPush([]).catch((err: Error) => err.message);
    unstubAllGlobals();
    expect(result).toBeUndefined();
    expect(calls()).toBe(2);
  });

  it('retries a shipped note after a 503', async () => {
    const calls = busyOnce(() => Response.json({ ok: true }));
    const post = { profile: 'personal', title: 'T', repo: 'r', url: 'https://x/pull/1' };
    const result = await hubShipped(post).catch((err: Error) => err.message);
    unstubAllGlobals();
    expect(result).toBeUndefined();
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
  it('drops query params a route does not list', async () => {
    const fetchMock = vi.fn(
      async () => new Response('{"replies":[]}', { headers: { 'content-type': 'application/json' } }),
    );
    stubGlobal('fetch', fetchMock);
    await assistantRoute('GET', new URL('http://x/api/assistant/history?who=A%20B&extra=1'), async () => '');
    unstubAllGlobals();
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toMatch(/\/history\?who=A%20B$/);
  });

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

describe('learnEvents', () => {
  it('keeps the last 60 user and assistant messages, each cut to 2000 characters', () => {
    const events = Array.from({ length: 100 }, (_, i) => ({
      id: `e${i}`,
      kind: i % 3 === 0 ? ('tool_use' as const) : ('user' as const),
      text: 'x'.repeat(3000),
      at: i,
      name: 'Bash',
      input: {},
      summary: '',
    }));
    const out = learnEvents(events as never);
    expect(out).toHaveLength(60);
    expect(out.every((e) => e.kind === 'user' && e.text.length === 2000)).toBe(true);
    expect(out.at(-1)?.id).toBe('e98');
  });
});

describe('homeRelative', () => {
  it('sends paths under home relative to it and expands them back', () => {
    const home = os.homedir();
    expect(homeRelative(`${home}/code/app`)).toBe('~/code/app');
    expect(homeRelative(`${home}x/app`)).toBe(`${home}x/app`);
    expect(expandHome('~/code/app')).toBe(`${home}/code/app`);
    expect(expandHome('/srv/~/app')).toBe('/srv/~/app');
  });
});

describe('hub address', () => {
  it('follows the hubUrl setting per call, even where an old hub database is left', async () => {
    const env = process.env.ASSISTANT_HUB;
    const saved = readFileSync(SETTINGS_FILE, 'utf8');
    const db = path.join(os.homedir(), '.agentview/assistant/assistant.db');
    mkdirSync(path.dirname(db), { recursive: true });
    writeFileSync(db, '');
    const seen: string[] = [];
    stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seen.push(new URL(url).origin);
        return Response.json({});
      }),
    );
    const debug = () => assistantRoute('GET', new URL('http://x/api/assistant/debug'), async () => '');
    try {
      delete process.env.ASSISTANT_HUB;
      writeFileSync(SETTINGS_FILE, JSON.stringify({ hubUrl: 'http://mini.example:7790' }));
      await debug();
      writeFileSync(SETTINGS_FILE, JSON.stringify({ hubUrl: 'http://studio.example:7790' }));
      await debug();
      expect(seen).toEqual(['http://mini.example:7790', 'http://studio.example:7790']);
    } finally {
      process.env.ASSISTANT_HUB = env;
      writeFileSync(SETTINGS_FILE, saved);
      rmSync(path.join(os.homedir(), '.agentview'), { recursive: true, force: true });
      unstubAllGlobals();
    }
  });

  it('uses localhost on the Mac whose launch agent runs the hub', () => {
    const env = process.env.ASSISTANT_HUB;
    const saved = readFileSync(SETTINGS_FILE, 'utf8');
    const agents = path.join(os.homedir(), 'Library/LaunchAgents');
    mkdirSync(agents, { recursive: true });
    writeFileSync(path.join(agents, 'no.pradhan.assistant.plist'), '');
    try {
      delete process.env.ASSISTANT_HUB;
      writeFileSync(SETTINGS_FILE, JSON.stringify({ hubUrl: 'http://mini.example:7790' }));
      expect(hubBase()).toBe('http://localhost:7790');
    } finally {
      process.env.ASSISTANT_HUB = env;
      writeFileSync(SETTINGS_FILE, saved);
      rmSync(path.join(os.homedir(), 'Library'), { recursive: true, force: true });
    }
  });
});
