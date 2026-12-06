import { describe, expect, it } from 'bun:test';
import { openDb } from '../core/db.js';
import { alreadyKnown, learnFromChat, type LearnChat } from './learn.js';
import { applyChanges } from '../core/sync.js';

const chat = (events: LearnChat['events'], title = 'Setup'): LearnChat => ({
  chat: 'c1',
  title,
  profile: 'work',
  events,
});
const user = (id: string, at: number, text = 'use bun, not npm') => ({ id, kind: 'user', text, at });
const tool = (id: string, at: number) => ({ id, kind: 'tool_use', text: 'ls', at });
const reply = { id: 'a1', kind: 'assistant', text: 'ok', at: 12 };
const taught = (...texts: string[]) => texts.map((text) => ({ text, why: 'I said so' }));

describe('learn from chats', () => {
  it('saves proposed memory claims with the chat as source and moves the cursor', async () => {
    const db = openDb(':memory:');
    const seen: string[][] = [];
    const run = async (_c: LearnChat, events: LearnChat['events']) => {
      seen.push(events.map((e) => e.id));
      return { claims: taught('Use bun, not npm.', 'b', 'c', 'd'), decisions: [] };
    };
    expect(await learnFromChat(db, chat([user('u1', 10), tool('t1', 11), reply]), 100, run)).toEqual({ proposed: 1 });
    expect(seen).toEqual([['u1', 'a1']]);
    expect(
      db
        .prepare(
          "SELECT text, page_id, heading, state, replaces, added_by, why, sources FROM facts WHERE id LIKE 'learn:%' ORDER BY text",
        )
        .all()[0],
    ).toEqual({
      text: 'Use bun, not npm.',
      page_id: null,
      heading: null,
      state: 'proposed',
      replaces: null,
      added_by: 'claude:c1',
      why: 'I said so',
      sources: '[{"kind":"chat","label":"Setup"}]',
    });
    expect(await learnFromChat(db, chat([user('u1', 10), reply]), 100, run)).toEqual({ proposed: 0 });
    expect(seen).toHaveLength(1);
    expect(await learnFromChat(db, chat([user('u1', 10), user('u2', 20)]), 100, run)).toEqual({ proposed: 1 });
    expect(seen).toEqual([['u1', 'a1'], ['u2']]);
    // Two memory proposals a day at most.
    expect(await learnFromChat(db, chat([user('u2', 20), user('u3', 30)]), 100, run)).toEqual({ proposed: 0 });
  });

  it('skips a restatement of a known claim', async () => {
    const db = openDb(':memory:');
    await learnFromChat(db, chat([user('u1', 10)]), 100, async () => ({
      claims: taught('Claude asks questions as plain text in the chat.'),
      decisions: [],
    }));
    expect(
      await learnFromChat(db, chat([user('u1', 10), user('u2', 20)]), 100, async () => ({
        claims: taught('Questions go as plain text in the chat, Claude asks.'),
        decisions: [],
      })),
    ).toEqual({ proposed: 0 });
  });

  it('records the chat folder in the source', async () => {
    const db = openDb(':memory:');
    await learnFromChat(db, { ...chat([user('u1', 10)]), folder: '/repo' }, 100, async () => ({
      claims: taught('Use bun.'),
      decisions: [],
    }));
    expect(db.prepare("SELECT sources FROM facts WHERE id LIKE 'learn:%'").get()).toEqual({
      sources: '[{"kind":"chat","label":"Setup","folder":"/repo"}]',
    });
  });

  it('keeps the cursor when the run fails and moves it when nothing is saved', async () => {
    const db = openDb(':memory:');
    const events = [user('u1', 10)];
    await expect(
      learnFromChat(db, chat(events), 100, async () => {
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    let asked = 0;
    const none = async () => {
      asked++;
      return { claims: [], decisions: [] };
    };
    expect(await learnFromChat(db, chat(events), 100, none)).toEqual({ proposed: 0 });
    await learnFromChat(db, chat(events), 100, none);
    expect(asked).toBe(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM facts').get()).toEqual({ n: 0 });
  });

  it('offers pages and saves decisions only when the chat names a ticket or PR', async () => {
    const db = openDb(':memory:');
    applyChanges(db, [
      {
        table: 'pages',
        id: 'p1',
        profile: 'work',
        updated_at: 1,
        fields: { title: 'Deploys', section: 'Ops', state: null },
      },
      {
        table: 'facts',
        id: 'f1',
        profile: 'work',
        updated_at: 1,
        fields: { text: 'As of 1 Nov 2026, deploys run on merge (OPS-1).', state: 'live', page_id: 'p1' },
      },
    ]);
    const offered: (string[] | null)[] = [];
    const decisions = [
      { text: 'As of 20 Nov 2026, deploys wait for a green check (OPS-2).', page: 'deploys' },
      { text: 'As of 20 Nov 2026, the importer uses bun (OPS-2).', page: 'Importer', section: 'Systems' },
      { text: 'As of 20 Nov 2026, the importer runs nightly (OPS-2).', page: 'importer', section: 'Other' },
      { text: 'As of 20 Nov 2026, a third decision (OPS-2).', page: 'p1' },
      { text: 'As of 20 Nov 2026, deploys run on merge (OPS-1).', page: 'p1' },
    ];
    const run = async (_c: LearnChat, _e: LearnChat['events'], _m: string[], pages: { id: string }[] | null) => {
      offered.push(pages ? pages.map((p) => p.id) : null);
      return { claims: [], decisions };
    };
    expect(await learnFromChat(db, chat([user('u1', 10, 'deploys are slow, see OPS-2')], 'Deploys'), 100, run)).toEqual(
      { proposed: 3 },
    );
    expect(offered).toEqual([['p1']]);
    const page = db.prepare("SELECT id, title, section, state FROM pages WHERE id LIKE 'learn:page:%'").all() as Record<
      string,
      string
    >[];
    expect(page).toEqual([{ id: page[0]?.id, title: 'Importer', section: 'Systems', state: 'proposed' }]);
    expect(db.prepare("SELECT text, page_id, state FROM facts WHERE id LIKE 'learn:%' ORDER BY text").all()).toEqual([
      { text: 'As of 20 Nov 2026, deploys wait for a green check (OPS-2).', page_id: 'p1', state: 'proposed' },
      { text: 'As of 20 Nov 2026, the importer uses bun (OPS-2).', page_id: page[0]?.id, state: 'proposed' },
    ]);
    await learnFromChat(db, chat([user('u2', 20, 'merged #123 and https://github.com/a/b/pull/9')]), 100, run);
    await learnFromChat(db, chat([user('u3', 30, 'use bun, see ABC-x and #')]), 100, run);
    expect(offered).toEqual([['p1'], [], null]);
  });

  it('does not take encodings, versions or colours for tickets, and ignores assistant text', async () => {
    const db = openDb(':memory:');
    const offered: (unknown[] | null)[] = [];
    const run = async (_c: LearnChat, _e: LearnChat['events'], _m: string[], pages: unknown[] | null) => {
      offered.push(pages);
      return { claims: [], decisions: [] };
    };
    const ask = (text: string, i: number, assistant = 'see OPS-2') =>
      learnFromChat(
        db,
        chat([user(`u${i}`, 10 * i, text), { id: `a${i}`, kind: 'assistant', text: assistant, at: 10 * i + 1 }]),
        100,
        run,
      );
    for (const [i, text] of [
      'save as UTF-8',
      'use SHA-1 and ISO-8601',
      'GPT-4 is slow',
      'color: #3a3a3a',
      'mix &#123; in',
    ].entries())
      await ask(text, i + 1);
    expect(offered).toEqual([null, null, null, null, null]);
    offered.length = 0;
    for (const [i, text] of ['fix ABC-123', 'see #42', 'https://github.com/a/b/pull/9'].entries())
      await ask(text, i + 10, 'ok');
    expect(offered.map((p) => p !== null)).toEqual([true, true, true]);
  });

  it('skips claims that exist in any state or look like secrets', async () => {
    const db = openDb(':memory:');
    const row = (id: string, state: string, text: string, page_id: string | null = null) => ({
      table: 'facts',
      id,
      profile: 'work' as const,
      updated_at: 1,
      fields: { text, state, page_id },
    });
    applyChanges(db, [
      row('a', 'live', 'Use bun, not npm.'),
      row('b', 'rejected', 'No em dashes.'),
      row('c', 'proposed', 'Prefer  short   answers', 'p1'),
    ]);
    const claims = taught(
      '  use BUN, not npm. ',
      'no em dashes.',
      'prefer short answers',
      'The password is hunter2',
      'Token abcdefghijklmnopqrstuvwxyz1234',
      'Run tests before commits.',
    );
    expect(await learnFromChat(db, chat([user('u1', 10)]), 100, async () => ({ claims, decisions: [] }))).toEqual({
      proposed: 1,
    });
    expect(db.prepare("SELECT text FROM facts WHERE id LIKE 'learn:%'").all()).toEqual([
      { text: 'Run tests before commits.' },
    ]);
  });

  it('skips reworded rejected and narrow claims and gives the run past decisions as examples', async () => {
    const db = openDb(':memory:');
    const now = 200 * 86_400_000;
    const row = (id: string, text: string, state: string, updated_at: number, reject_reason: string | null = null) => ({
      table: 'facts',
      id,
      profile: 'work' as const,
      updated_at,
      fields: { text, state, added_by: 'claude:c0', reject_reason },
    });
    applyChanges(db, [
      row('learn:a', 'Never use em dashes in replies.', 'rejected', now - 1000),
      row('learn:b', 'Always deploy on Fridays afternoon.', 'rejected', now - 100 * 86_400_000, 'Wrong'),
      row('learn:c', 'Prefer bun over npm for scripts.', 'live', now - 500),
    ]);
    let examples: string[] = [];
    const claims = taught(
      'Replies should never use em dashes.',
      'Deploy always on Fridays afternoon.',
      'Keep the intro short in this deck.',
      'Run tests before commits.',
    );
    const run = async (
      _c: LearnChat,
      _e: LearnChat['events'],
      _m: string[],
      _p: unknown,
      _n: number,
      x: string[] = [],
    ) => {
      examples = x;
      return { claims, decisions: [] };
    };
    expect(await learnFromChat(db, chat([user('u1', 10)]), now, run)).toEqual({ proposed: 1 });
    expect(examples).toEqual([
      'Approved before, propose claims like these:',
      '- Prefer bun over npm for scripts.',
      '',
      'Rejected before, do not propose claims like these:',
      '- Never use em dashes in replies.',
      '- Always deploy on Fridays afternoon. [Wrong]',
    ]);
    expect(db.prepare("SELECT text, why FROM facts WHERE id LIKE 'learn:%' AND state = 'proposed'").all()).toEqual([
      { text: 'Run tests before commits.', why: 'I said so' },
    ]);
  });

  it('files a decision under a near-title page and creates a page for a rejected title', async () => {
    const db = openDb(':memory:');
    applyChanges(db, [
      {
        table: 'pages',
        id: 'p1',
        profile: 'work',
        updated_at: 1,
        fields: { title: 'Importer', section: 'Ops', state: null },
      },
      {
        table: 'pages',
        id: 'p2',
        profile: 'work',
        updated_at: 1,
        fields: { title: 'Billing', section: 'Ops', state: 'rejected' },
      },
    ]);
    const decisions = [
      { text: 'As of 20 Nov 2026, the importer runs nightly (OPS-2).', page: 'The importers' },
      { text: 'As of 20 Nov 2026, billing closes monthly (OPS-3).', page: 'Billing', section: 'Finance' },
    ];
    await learnFromChat(db, chat([user('u1', 10, 'OPS-2 and OPS-3 settled')]), 100, async () => ({
      claims: [],
      decisions,
    }));
    expect(db.prepare("SELECT title FROM pages WHERE id LIKE 'learn:page:%'").all()).toEqual([{ title: 'Billing' }]);
    expect(db.prepare("SELECT page_id FROM facts WHERE id LIKE 'learn:%' AND text LIKE '%importer%'").all()).toEqual([
      { page_id: 'p1' },
    ]);
  });

  it('tells the run about live and proposed claims, page or not', async () => {
    const db = openDb(':memory:');
    const row = (id: string, state: string, text: string, page_id: string | null = null) => ({
      table: 'facts',
      id,
      profile: 'work' as const,
      updated_at: 1,
      fields: { text, state, page_id },
    });
    applyChanges(db, [
      row('a', 'live', 'Use bun.'),
      row('b', 'live', 'Gateway limits 60 a minute.', 'p1'),
      row('c', 'proposed', 'Short answers.'),
      row('d', 'rejected', 'No em dashes.'),
    ]);
    let memory: string[] = [];
    await learnFromChat(db, chat([user('u1', 10)]), 100, async (_c, _e, m) => {
      memory = m;
      return { claims: [], decisions: [] };
    });
    expect(memory.sort()).toEqual(['Gateway limits 60 a minute.', 'Short answers.', 'Use bun.']);
    expect(
      alreadyKnown([
        { text: 'x', state: null },
        { text: 'y', state: 'retired' },
      ]),
    ).toEqual(['x']);
  });
});
