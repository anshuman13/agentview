import { describe, expect, it } from 'bun:test';
import { openDb } from '../core/db.js';
import { learnFromChat, learnPrompt, type LearnChat, type Taught } from './learn.js';
import { savedId } from '../../../shared/wiki/savedAtOnce.js';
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
});

describe('memories saved at once', () => {
  const DAY = 86_400_000;
  const now = 200 * DAY;
  const words = 'please always write short commit messages';
  const rule: Taught = { text: 'Always write short commit messages.', why: 'Always write  short commit messages' };
  const said = (text: string, extra: Partial<LearnChat> = {}, kind = 'user'): LearnChat => ({
    ...chat([user('u0', 10, 'hi'), { id: 'x', kind, text, at: 11 }]),
    ...extra,
  });
  type Fields = Record<string, unknown>;
  const put = (db: ReturnType<typeof openDb>, id: string, fields: Fields, updated_at = now - 30 * DAY) =>
    applyChanges(db, [{ table: 'facts', id, profile: 'work', updated_at, fields }]);
  const learn = (db: ReturnType<typeof openDb>, c: LearnChat, t: Taught = rule, at = now) =>
    learnFromChat(db, c, at, async () => ({ claims: [t], decisions: [] }));
  const facts = (db: ReturnType<typeof openDb>) =>
    db.prepare('SELECT id, state, replaces, why, superseded_by FROM facts ORDER BY rowid').all() as {
      id: string;
      state: string;
      replaces: string | null;
      why: string | null;
      superseded_by: string | null;
    }[];
  const stateAfter = async (c: LearnChat, t: Taught = rule) => {
    const db = openDb(':memory:');
    await learn(db, c, t);
    return facts(db)[0]?.state;
  };

  it('saves what you said live, with your words', async () => {
    const db = openDb(':memory:');
    await learn(db, said(words));
    expect(facts(db)).toEqual([
      { id: savedId(rule.text), state: 'live', replaces: null, why: rule.why as string, superseded_by: null },
    ]);
  });

  it('asks when the words are not yours', async () => {
    const waits: [string, LearnChat, Taught?][] = [
      ['only the assistant said it', said(words, {}, 'assistant')],
      ['made up', said('something else entirely')],
      ['in a code block', said(`look:\n\`\`\`\n${words}\n\`\`\``)],
      ['in a code block cut short', said(`look:\n\`\`\`\n${words}\nmore`)],
      ['in a pasted block', said(`<pasted_content id="1">\n${words}\n</pasted_content>\nwhat is this?`)],
      ['in a quoted line', said(`they wrote\n> ${words}\nis that right?`)],
      ['in a very long message', said(`${words}. ${'other text '.repeat(150)}`)],
      ['across a block', said('always write\n```\nx\n```\nshort commit messages')],
      ['two words', said(words), { ...rule, why: 'commit messages' }],
      ['part of a word', said('rewrite short commit messagesets'), { ...rule, why: 'write short commit messages' }],
      ['no words given', said(words), { text: rule.text }],
      ['a chat a run writes in', said(words, { scripted: true })],
    ];
    for (const [name, c, t] of waits) expect([name, await stateAfter(c, t)]).toEqual([name, 'proposed']);
    expect(await stateAfter(said(`\`\`\`\ncode\n\`\`\`\n${words}`))).toBe('live');
  });

  it('does not take words from before the last run as said now', async () => {
    const db = openDb(':memory:');
    const c = chat([user('u1', now - 10, words)]);
    await learnFromChat(db, c, now, async () => ({ claims: [], decisions: [] }));
    await learn(db, { ...c, events: [...c.events, user('u2', now - 5, 'thanks')] });
    expect(facts(db)[0]?.state).toBe('proposed');
  });

  for (const pinned of [null, 5])
    it(`asks when a rule changes a ${pinned ? 'pinned ' : ''}memory, which stays until you approve`, async () => {
      const db = openDb(':memory:');
      put(db, 'old', { text: 'Always write long commit messages.', state: 'live', at: 1, pinned });
      const never = { text: 'Never write long commit messages.', why: 'never write long commit messages' };
      const c = said('never write long commit messages');
      const known: string[][] = [];
      await learnFromChat(db, c, now, async (_c, _e, memory) => {
        known.push(memory);
        return { claims: [{ ...never, changes: '[old]' }], decisions: [] };
      });
      expect(known).toEqual([['[old] Always write long commit messages.']]);
      expect(facts(db)).toMatchObject([
        { id: 'old', state: 'live', superseded_by: null },
        { state: 'proposed', replaces: 'old', why: never.why },
      ]);
      // The same change in other words is not asked twice, also after you turned it down.
      const again = { text: 'Do not write long commit messages, never.', why: never.why, changes: 'old' };
      const suggestion = facts(db)[1].id;
      for (const state of ['proposed', 'rejected']) {
        put(db, suggestion, { state }, now + 1);
        await learn(db, { ...c, chat: `c-${state}` }, again, now + DAY);
        expect(facts(db)).toHaveLength(2);
      }
    });

  it('drops a restatement that names no change, and asks when the named memory does not exist', async () => {
    const db = openDb(':memory:');
    put(db, 'old', { text: 'Always write long commit messages.', state: 'live', at: 1 });
    await learn(db, said('never write long commit messages'), {
      text: 'Never write long commit messages.',
      why: 'never write long commit messages',
    });
    expect(facts(db)).toHaveLength(1);
    await learn(db, said('prefer tabs over spaces', { chat: 'c2' }), {
      text: 'Prefer tabs over spaces.',
      why: 'prefer tabs over spaces',
      changes: 'gone',
    });
    expect(facts(db)[1]).toMatchObject({ state: 'proposed', replaces: null });
  });

  it('can go back to a rule that was replaced', async () => {
    const db = openDb(':memory:');
    await learn(db, said(words));
    const first = savedId(rule.text);
    put(db, 'new', { text: 'Never write short commit messages.', state: 'live', at: 1 });
    put(db, first, { superseded_by: 'new' }, now + 1);
    await learn(db, said(words, { chat: 'c2' }), { ...rule, changes: 'new' }, now + DAY);
    expect(facts(db)).toHaveLength(3);
    expect(facts(db)[2]).toMatchObject({ state: 'proposed', replaces: 'new' });
  });

  it('does not learn a rule again after Undo', async () => {
    const db = openDb(':memory:');
    await learn(db, said(words));
    put(db, savedId(rule.text), { state: 'rejected', decided_at: now + 1, reject_reason: 'Undone' }, now + 1);
    await learn(db, said(words, { chat: 'c2' }), rule, now + DAY);
    await learn(
      db,
      said(words, { chat: 'c3' }),
      { ...rule, text: 'Commit messages: always write short ones.' },
      now + DAY,
    );
    expect(facts(db)).toMatchObject([{ state: 'rejected' }]);
  });

  it('asks while most of what it saved was undone, and stops at two a day with saved ones counted', async () => {
    const db = openDb(':memory:');
    const topics = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
    for (const t of topics)
      put(db, savedId(`${t} topic`), { text: `${t} topic`, state: 'rejected', decided_at: now - DAY, at: 1 });
    await learn(db, said(words));
    expect(facts(db).at(-1)).toMatchObject({ state: 'proposed' });

    const day = openDb(':memory:');
    for (const [i, t] of ['tabs over spaces', 'bun over other runners', 'plain words everywhere'].entries())
      await learn(day, said(`prefer ${t}`, { chat: `c${i}` }), { text: `Prefer ${t}.`, why: `prefer ${t}` });
    expect(facts(day).map((f) => f.state)).toEqual(['live', 'live']);
  });

  it('tells the learner what never to save and what does not count as said', () => {
    const prompt = learnPrompt([user('u1', 1, words)], [], null, now, []);
    for (const part of [
      'account balances',
      'salary',
      'health',
      "other people's private details",
      'addresses',
      'travel bookings',
      'file contents',
      'a fact about one project',
      'a tool, a web page, a file or a text I pasted',
    ])
      expect(prompt).toContain(part);
  });
});

describe('a memory a chat found to be out of date', () => {
  const DAY = 86_400_000;
  const run = async () => ({ claims: [], decisions: [], doubts: [{ id: '[m1]', found: 'it runs on port 4100.' }] });
  const asked = async (doubt: string | null, extra: Record<string, string> = {}) => {
    const db = openDb(':memory:');
    applyChanges(db, [
      {
        table: 'facts',
        id: 'm1',
        profile: 'work',
        updated_at: 1,
        fields: { text: 'The test shop runs on port 4000.', state: 'live', doubt, ...extra },
      },
    ]);
    await learnFromChat(db, chat([user('u1', 10)]), 200 * DAY, run);
    const row = db.prepare("SELECT doubt FROM facts WHERE id = 'm1'").get() as { doubt: string | null };
    return JSON.parse(row.doubt ?? 'null');
  };
  const open = { at: 200 * DAY, found: 'it runs on port 4100' };

  it('is asked about, and again only 90 days after you called it still true', async () => {
    expect(await asked(null)).toEqual(open);
    expect(await asked(JSON.stringify({ settled: 111 * DAY }))).toEqual({ settled: 111 * DAY });
    expect(await asked(JSON.stringify({ settled: 110 * DAY, beside: ['m2'] }))).toEqual({ ...open, beside: ['m2'] });
  });

  it('keeps the first reason, and a claim on a page is left alone', async () => {
    expect(await asked(JSON.stringify({ at: 5, found: 'it moved' }))).toEqual({ at: 5, found: 'it moved' });
    expect(await asked(null, { page_id: 'p1' })).toBeNull();
  });
});
