import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'bun:test';
import { givenPreferences, type Preference } from '../../../../shared/workspace/preferences.js';
import { preferencesText, WIKI_RULES, wikiProposeTool, wikiRetireTool, wikiSearchTool } from './wiki.js';
import { hubRows } from '../../integrations/assistant.js';
import { stubGlobal, unstubAllGlobals } from '../../../../testing.js';

afterEach(() => unstubAllGlobals());

const search = (query: string) =>
  wikiSearchTool.handler(
    { query, profile: 'work' },
    {
      cwd: '/tmp',
      chatId: null,
      provider: 'claude',
      host: { setStatus: () => undefined, openFile: () => undefined, phoneAlarm: async () => '' },
    },
  );

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('wiki_search lists current claims before old ones and marks the old block', async () => {
  const claims = [
    { id: 'old', text: 'Limit is 30', at: Date.now(), state: 'live', superseded_by: 'new', page_id: 'p' },
    { id: 'new', text: 'Limit is 60', at: Date.now(), state: 'live', superseded_by: null, page_id: 'p' },
  ];
  stubGlobal(
    'fetch',
    vi.fn(async () => json(200, { pages: [], claims })),
  );
  const text = await search('limit');
  expect(text.indexOf('[new]')).toBeGreaterThan(-1);
  expect(text.indexOf('[new]')).toBeLessThan(text.indexOf('may be out of date'));
  expect(text.indexOf('may be out of date')).toBeLessThan(text.indexOf('[old]'));
});

const propose = (text: string, profile: 'work' | 'personal' = 'work', why?: string, page: string | undefined = 'Ops') =>
  wikiProposeTool.handler(
    { text, sources: [], profile, why, page, section: 'Systems' },
    {
      cwd: '/tmp',
      chatId: 'c1',
      provider: 'claude',
      host: { setStatus: () => undefined, openFile: () => undefined, phoneAlarm: async () => '' },
    },
  );

test('wiki_propose names a similar live or proposed claim of the same profile and still saves', async () => {
  const fact = (id: string, profile: string, state: string, text: string, extra = {}) => ({
    table: 'facts',
    id,
    profile,
    deleted: false,
    updated_at: 1,
    fields: { text, state, ...extra },
  });
  const changes = [
    fact('live1', 'work', 'live', 'The gateway limits each user to 60 requests a minute'),
    fact('mine', 'personal', 'live', 'Deploys happen every Friday afternoon'),
    fact('gone', 'work', 'live', 'Deploys happen every Friday afternoon', { superseded_by: 'live1' }),
  ];
  const pushed: unknown[] = [];
  stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') pushed.push(JSON.parse(String(init.body)));
      return json(200, { version: 1, hasMore: false, changes: init?.method === 'POST' ? [] : changes });
    }),
  );
  expect(await propose('Gateway limits every user to 60 requests per minute')).toContain(
    'Similar to [live1]: The gateway limits each user to 60 requests a minute. Pass replaces if it updates that claim.',
  );
  expect(await propose('Deploys happen every Friday afternoon')).not.toContain('Similar to');
  expect(await propose('Brand new unrelated claim')).toMatch(/^Proposed \[[^\]]+\] for the user to approve\.$/);
  expect(pushed).toHaveLength(3);
});

test('wiki_propose saves nothing for a rejected, already proposed or live claim', async () => {
  const day = 86_400_000;
  const fact = (id: string, profile: string, state: string, text: string, updated_at = 1) => ({
    table: 'facts',
    id,
    profile,
    deleted: false,
    updated_at,
    fields: { text, state },
  });
  const changes = [
    fact('rej10', 'work', 'rejected', 'The gateway limits each user to 60 requests a minute', Date.now() - 10 * day),
    fact('rej100', 'work', 'rejected', 'The importer retries failed uploads five times daily', Date.now() - 100 * day),
    fact('rejOther', 'personal', 'rejected', 'Deploys happen every Friday afternoon', Date.now() - day),
    fact('prop', 'work', 'proposed', 'Billing runs on the first of the month'),
    fact('live', 'work', 'live', 'Search results are cached for ten minutes'),
  ];
  const pushed: unknown[] = [];
  stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') pushed.push(JSON.parse(String(init.body)));
      return json(200, { version: 1, hasMore: false, changes: init?.method === 'POST' ? [] : changes });
    }),
  );
  expect(await propose('Gateway limits every user to 60 requests per minute')).toBe(
    'Not proposed: Like a rejected claim. Do not propose it again.',
  );
  expect(await propose('The importer retries failed uploads five times daily')).toBe(
    'Not proposed: Like a rejected claim. Do not propose it again.',
  );
  expect(await propose('The staging password is hunter2')).toBe(
    'Not proposed: Contains a password. Do not propose it again.',
  );
  expect(await propose('Staging has its own login', 'work', 'It said password = hunter2')).toBe(
    'Not proposed: The page, heading, why or sources contain a password. Leave it out.',
  );
  expect(await propose('Deploys happen every Friday afternoon')).toMatch(/^Proposed /);
  expect(await propose('  billing RUNS on  the first of the month ')).toBe('Already proposed as [prop].');
  expect(await propose('Search results are cached for ten minutes')).toBe('Already live as [live].');
  expect(await propose('Search results are cached for ten minutes, per user')).toContain('Similar to [live]');
  expect(pushed).toHaveLength(2);
});

test('wiki_propose refuses a claim without a page and does not ask the hub', async () => {
  const fetch = vi.fn(async () => json(200, {}));
  stubGlobal('fetch', fetch);
  expect(await propose('Always answer in short sentences', 'work', undefined, ' ')).toStartWith(
    'Not proposed: Memory learns what the user says by itself',
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(WIKI_RULES).not.toMatch(/memory|preference/i);
});

type PreferenceCase<T> = { name: string; profile: string; facts: Preference[]; expected: T };
const preferenceCases = <T>(file: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../../shared/fixtures/${file}.json`, import.meta.url), 'utf8'),
  ) as PreferenceCase<T>[];

test('givenPreferences follows the shared cases', () => {
  for (const c of preferenceCases<string[]>('preferences'))
    expect(
      givenPreferences(c.facts, c.profile).given.map((f) => f.id),
      c.name,
    ).toEqual(c.expected);
  for (const c of preferenceCases<number>('preferences-left'))
    expect(givenPreferences(c.facts, c.profile).left, c.name).toBe(c.expected);
});

test('preferencesText ends with how many claims did not fit', async () => {
  const now = Date.now();
  const fact = (id: string, text: string, at: number) => ({
    table: 'facts',
    id,
    profile: 'work',
    deleted: false,
    updated_at: at,
    fields: { text, state: 'live', at },
  });
  const changes = [
    fact('short1', 'Use tabs', now),
    fact('long', 'long rule '.repeat(601), now - 1),
    fact('short2', 'Write plainly', now - 2),
  ];
  // Version 0 is below the mirror's, so it drops the rows of the tests before.
  stubGlobal(
    'fetch',
    vi.fn(async () => json(200, { version: 0, hasMore: false, changes })),
  );
  await hubRows('facts');
  expect(preferencesText('/tmp')).toBe(
    "The user's approved preferences:\n- Use tabs\n- Write plainly\n1 more: use wiki_search",
  );
});

test('preferencesText is empty and does not throw while the hub is unreachable', async () => {
  stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('offline');
    }),
  );
  expect(() => preferencesText('/tmp')).not.toThrow();
});

test('wiki_retire retires only a live or proposed claim of the profile', async () => {
  const fact = (id: string, profile: string, state: string) => ({
    table: 'facts',
    id,
    profile,
    deleted: false,
    updated_at: 1,
    fields: { text: `claim ${id}`, state },
  });
  const changes = [fact('live1', 'work', 'live'), fact('old', 'work', 'retired'), fact('other', 'personal', 'live')];
  const pushed: { changes: { id: string; fields: unknown }[] }[] = [];
  stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') pushed.push(JSON.parse(String(init.body)));
      return json(200, { version: 1, hasMore: false, changes: init?.method === 'POST' ? [] : changes });
    }),
  );
  const ctx = {
    cwd: '/tmp',
    chatId: null,
    provider: 'claude' as const,
    host: { setStatus: () => undefined, openFile: () => undefined, phoneAlarm: async () => '' },
  };
  const retire = (id: string) => wikiRetireTool.handler({ id, profile: 'work' }, ctx);
  expect(await retire('[live1]')).toBe('Retired [live1]: claim live1');
  expect(await retire('old')).toContain('No live or proposed claim [old]');
  expect(await retire('other')).toContain('No live or proposed claim [other]');
  expect(pushed).toHaveLength(1);
  expect(pushed[0].changes[0]).toMatchObject({ id: 'live1', fields: { state: 'retired' } });
});
