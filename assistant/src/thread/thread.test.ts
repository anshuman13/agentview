import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { markLimited } from '../../../server/src/agent/claude/accounts.js';
import { DAY, HOUR, MIN } from '../../../shared/time.js';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import { openDb, type Profile } from '../core/db.js';
import { applyChanges, type Change, exchange, pullChanges } from '../core/sync.js';
import type { AnswerDeps } from './answer.js';
import { list, lookupTools, read, search, titleOf } from './lookup.js';
import { answerer } from './thread.js';
import { history, nextQuestion, pruneThread, type Question } from './rows.js';
import { ALLOWED, guard, otherServers } from './tools.js';

type Options = Parameters<AnswerDeps['ask']>[2];
type Handlers = Record<string, { handler: (a: unknown, extra: unknown) => Promise<{ content: { text: string }[] }> }>;
type Call = {
  account: string;
  prompt: string;
  options: Options;
  signal: AbortSignal;
  tool: (name: string, input: unknown) => Promise<string>;
};
type Script = (call: Call) => AsyncGenerator<unknown>;

const limits = path.join(process.env.AGENTVIEW_LIMITS_DIR ?? '', 'limits.json');
const signIn = (dir: string | undefined) => {
  mkdirSync(dir ?? '', { recursive: true });
  writeFileSync(path.join(dir ?? '', '.claude.json'), JSON.stringify({ oauthAccount: {} }));
};

let db: Database;
let calls: Call[];

beforeEach(() => {
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']) stubEnv(key, undefined);
  signIn(process.env.AGENTVIEW_ALT_CLAUDE);
  signIn(process.env.CLAUDE_CONFIG_DIR);
  db = openDb(':memory:');
  calls = [];
});
afterEach(() => {
  unstubAllEnvs();
  rmSync(limits, { force: true });
  db.close();
});

const uses = (name: string, input: unknown = {}) => ({
  type: 'assistant',
  message: { content: [{ type: 'tool_use', name, input }] },
});
const says = (result: string) => ({ type: 'result', subtype: 'success', is_error: false, result });
const answers = (text: string): Script =>
  async function* () {
    yield says(text);
  };

function start(script: Script, opts = {}) {
  const ask = (account: string, prompt: string, options: Options, _ms: number, _job: unknown, signal: AbortSignal) => {
    const { codex } = options.mcpServers as unknown as { codex: { instance: { _registeredTools: Handlers } } };
    const tools = codex.instance._registeredTools;
    const call: Call = {
      account,
      prompt,
      options,
      signal,
      tool: async (name, input) => (await tools[name].handler(input, {})).content[0].text,
    };
    calls.push(call);
    return script(call);
  };
  const deps = {
    ask,
    servers: async () => ['claude_ai_Slack', 'claude_ai_Gmail', 'claude_ai_Interactive_Brokers_IBKR'],
    verify: async () => true,
  } as unknown as AnswerDeps;
  return answerer(() => db, deps, { grace: 5, ...opts });
}

const push = (id: string, fields: Change['fields'], t = Date.now(), profile: Profile = 'work') =>
  exchange(db, 0, [{ table: 'thread', id, profile, updated_at: t, fields }]);
const asked = (id: string, text: string, at = Date.now(), profile: Profile = 'work') =>
  push(id, { kind: 'question', text, at, state: 'asked' }, at, profile);
const row = (id: string) => pullChanges(db, 0).changes.find((c) => c.table === 'thread' && c.id === id);
const fields = (id: string) => row(id)?.fields ?? {};
const settled = async (script: Script, opts = {}) => {
  const a = start(script, opts);
  a.wake();
  await a.idle();
};
const until = async (test: () => boolean) => {
  for (let i = 0; i < 200 && !test(); i++) await Bun.sleep(1);
  expect(test()).toBe(true);
};
const aborted = (signal: AbortSignal) =>
  new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r())));

const put = (table: string, id: string, profile: Profile, f: Change['fields'], t = Date.now()) =>
  applyChanges(db, [{ table, id, profile, updated_at: t, fields: f }]);

describe('an answer', () => {
  it('is saved with its step on the way and only the sources that were really read', async () => {
    put('meetings', 'm1', 'work', { title: 'Rollout review', starts_at: Date.now() });
    asked('q', 'What did we decide about the rollout?');
    let step: unknown;
    await settled(async function* ({ tool }) {
      yield uses('mcp__codex__read', { type: 'meeting', id: 'm1' });
      step = fields('q').step;
      expect(fields('q')).toMatchObject({ state: 'answering', tries: 1 });
      yield { type: 'user', message: { content: [{ type: 'tool_result', content: 'see https://example.com/doc' }] } };
      await tool('name_sources', {
        sources: [
          { type: 'meeting', id: 'm1' },
          { type: 'meeting', id: 'made-up' },
          { type: 'link', url: 'https://example.com/other', title: 'Made up' },
          { type: 'link', url: 'https://example.com/doc', title: 'Plan' },
        ],
      });
      yield says('It starts on Monday.');
    });
    expect(step).toBe('Looking in your meetings…');
    expect(fields('q')).toMatchObject({ state: 'done', step: null, answer: 'It starts on Monday.', error: null });
    expect(JSON.parse(String(fields('q').sources))).toEqual([
      { type: 'meeting', id: 'm1', title: 'Rollout review', url: null },
      { type: 'link', id: null, title: 'Plan', url: 'https://example.com/doc' },
    ]);
    expect(calls[0].account).toBe('alt');
    expect(calls[0].options.model).toBe('sonnet');
  });

  it('runs one question at a time per profile, the oldest first', async () => {
    const t = Date.now();
    asked('b', 'Second?', t - 1);
    asked('a', 'First?', t - 2);
    let open = 0;
    await settled(async function* () {
      expect(++open).toBe(1);
      await Bun.sleep(2);
      open--;
      yield says('Yes.');
    });
    expect(calls.map((c) => c.prompt.endsWith('First?'))).toEqual([true, false]);
    expect([fields('a').state, fields('b').state]).toEqual(['done', 'done']);
  });

  it('leaves task cards and kinds it does not know alone', async () => {
    push('card', { kind: 'task', text: 'Buy milk', state: 'asked', item_id: 'i1' });
    push('new', { kind: 'job', text: 'Compare them', state: 'asked' });
    await settled(answers('No.'));
    expect(calls).toHaveLength(0);
  });
});

describe('Stop and Try again', () => {
  it('stops the run, also from a phone whose clock is behind, and drops an answer that comes late', async () => {
    const phone = Date.now() - 5 * MIN;
    asked('q', 'How many?', phone);
    const a = start(async function* ({ signal }) {
      await aborted(signal);
      yield uses('mcp__codex__search');
      yield says('Too late.');
    });
    a.wake();
    await until(() => calls.length === 1);
    push('q', { state: 'stopped' }, phone + 2000);
    a.wake();
    await a.idle();
    expect(fields('q')).toMatchObject({ state: 'stopped', answer: null });
  });

  it('frees the profile when a stopped run never ends', async () => {
    asked('q', 'How many?', Date.now() - 10);
    const a = start(async function* () {
      if (calls.length === 1)
        await new Promise(() => {
          // Never settles.
        });
      yield says('Two.');
    });
    a.wake();
    await until(() => calls.length === 1);
    push('q', { state: 'stopped' });
    asked('next', 'And now?');
    a.wake();
    await a.idle();
    expect([fields('q').state, fields('next').state]).toEqual(['stopped', 'done']);
  });

  it('answers again after Try again, with the old error gone', async () => {
    asked('q', 'How many?', Date.now() - 10);
    await settled(async function* () {
      yield { type: 'result', subtype: 'error_during_execution', is_error: true };
    });
    expect(fields('q')).toMatchObject({ state: 'failed', error: 'Mordin could not answer this.', until: null });
    push('q', { state: 'asked' }, (row('q')?.field_times.state ?? 0) + 1);
    await settled(answers('Three.'));
    expect(fields('q')).toMatchObject({ state: 'done', answer: 'Three.', error: null, tries: 1 });
  });

  it('is not asked again by a phone whose clock runs ahead', async () => {
    const phone = Date.now() + MIN;
    asked('q', 'How many?', phone);
    await settled(answers('Three.'));
    expect(row('q')?.field_times.state).toBeGreaterThan(phone);
    push('q', { state: 'asked' }, phone);
    expect(fields('q').state).toBe('done');
  });
});

describe('a question that cannot be answered', () => {
  const refused = async () => {
    asked('q', 'How many?');
    await settled(answers('Never.'));
    expect(calls).toHaveLength(0);
    expect(fields('q').state).toBe('failed');
    return fields('q');
  };

  it('is refused at the usage limit, with the time it ends', async () => {
    const end = Date.now() + HOUR;
    markLimited('alt', end);
    expect(await refused()).toMatchObject({ error: 'The work Claude account is at its usage limit.', until: end });
  });

  it('says when the limit ends if the run hits it, and never moves to the other account', async () => {
    const end = Date.now() + HOUR;
    asked('q', 'How many?');
    // biome-ignore lint/correctness/useYield: the run ends before its first message
    await settled(async function* () {
      markLimited('alt', end);
      throw new Error('Stopped before using extra usage');
    });
    expect(calls.map((c) => c.account)).toEqual(['alt']);
    expect(fields('q')).toMatchObject({ state: 'failed', until: end });
  });

  it('is refused while API credentials are set', async () => {
    stubEnv('ANTHROPIC_API_KEY', 'x');
    expect((await refused()).error).toContain('API credentials');
  });

  it('is refused while the account of its profile is signed out', async () => {
    rmSync(path.join(process.env.AGENTVIEW_ALT_CLAUDE ?? '', '.claude.json'));
    expect((await refused()).error).toBe("The work Claude account is not signed in on Mordin's Mac.");
  });

  it('fails when the time is up', async () => {
    asked('q', 'How many?');
    await settled(
      async function* ({ signal }) {
        await aborted(signal);
        yield says('Too late.');
      },
      { limit: 5 },
    );
    expect(fields('q')).toMatchObject({ state: 'failed', answer: null });
    expect(fields('q').error).toContain('3 minutes');
  });

  it('runs once more after a restart cut it off, and fails after the second', async () => {
    push('q', { kind: 'question', text: 'How many?', at: 1, state: 'answering', tries: 1 }, Date.now() - 10);
    const a = start(async function* ({ signal }) {
      await aborted(signal);
      yield says('Late.');
    });
    a.wake();
    await until(() => calls.length === 1);
    expect(fields('q')).toMatchObject({ state: 'answering', tries: 2 });
    await settled(answers('Never.'));
    expect(calls).toHaveLength(1);
    expect(fields('q')).toMatchObject({ state: 'failed', error: 'Mordin was restarted twice while answering this.' });
    a.wake();
    await a.idle();
  });
});

describe('what the model gets of the thread', () => {
  const now = Date.now();
  const done = (id: string, at: number, answer: string, profile: Profile = 'work', state = 'done') =>
    put('thread', id, profile, { kind: 'question', text: `Q ${id}`, at, state, answer }, at);
  const question: Question = { id: 'q', profile: 'work', text: 'And?', at: now, state: 'asked', tries: null };
  const ids = () => history(db, question, now).map((e) => e.text.slice(2));

  it('is the last 6 answered questions of 24 hours, oldest first', () => {
    for (let i = 1; i <= 8; i++) done(String(i), now - i * MIN, 'A');
    done('old', now - DAY - 1, 'A');
    done('other', now - 1, 'A', 'personal');
    done('gone', now - 1, 'A', 'work', 'stopped');
    expect(ids()).toEqual(['6', '5', '4', '3', '2', '1']);
  });

  it('has at most 12,000 characters, the newest kept', () => {
    for (let i = 1; i <= 3; i++) done(String(i), now - i * MIN, 'x'.repeat(7000));
    const got = history(db, question, now);
    expect(got.map((e) => e.text)).toEqual(['Q 2', 'Q 1']);
    expect(got.reduce((n, e) => n + e.text.length + e.answer.length, 0)).toBe(12_000);
  });

  it('is emptied and deleted after 90 days', () => {
    done('old', now - 91 * DAY, 'Secret');
    done('new', now - 89 * DAY, 'Kept');
    pruneThread(db, now);
    expect(row('old')).toMatchObject({ deleted: true, fields: { text: null, answer: null } });
    expect(row('new')).toMatchObject({ deleted: false, fields: { answer: 'Kept' } });
    const { version } = pullChanges(db, 0);
    pruneThread(db, now);
    expect(pullChanges(db, 0).version).toBe(version);
  });
});

for (const [mine, other] of [
  ['work', 'personal'],
  ['personal', 'work'],
] as [Profile, Profile][])
  describe(`a ${mine} question`, () => {
    beforeEach(() => {
      const now = Date.now();
      for (const p of [mine, other]) {
        put('items', `task-${p}`, p, { title: `Lantern task ${p}`, status: 'open' });
        put('meetings', `meet-${p}`, p, { title: `Lantern meeting ${p}`, starts_at: now });
        put('pages', 'page', p, { title: `Lantern page ${p}`, state: 'live' });
        put('facts', `fact-${p}`, p, { text: `Lantern claim ${p}`, page_id: 'page' });
        put('thread', `old-${p}`, p, {
          kind: 'question',
          text: `Lantern ${p}?`,
          answer: p,
          state: 'done',
          at: now - 1,
        });
        db.prepare(
          'INSERT INTO transcripts (profile, id, doc, text, folded, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(p, `meet-${p}`, 'd', `The lantern words ${p}`, `the lantern words ${p}`, now);
      }
    });

    it(`gets no row, history or account of ${other}`, async () => {
      asked('q', 'Where is the lantern?', Date.now(), mine);
      const seen: string[] = [];
      await settled(async function* ({ tool }) {
        seen.push(await tool('search', { query: 'lantern' }));
        for (const what of ['open_tasks', 'done_tasks', 'meetings']) seen.push(await tool('list', { what }));
        for (const [type, id] of [
          ['task', 'task'],
          ['meeting', 'meet'],
        ]) {
          seen.push(await tool('read', { type, id: `${id}-${mine}` }));
          expect(await tool('read', { type, id: `${id}-${other}` })).toBe('Nothing found.');
        }
        seen.push(await tool('read', { type: 'page', id: 'page', profile: other }));
        await tool('name_sources', { sources: [{ type: 'task', id: `task-${other}` }] });
        yield says('Here.');
      });
      const { account, prompt, options } = calls[0];
      const all = [...seen, prompt, String(options.systemPrompt)].join('\n');
      for (const what of ['task', 'meeting', 'page', 'claim', 'words']) expect(all).toContain(`antern ${what} ${mine}`);
      expect(all).toContain(`Lantern ${mine}?`);
      expect(all).not.toContain(other);
      expect(account).toBe(mine === 'work' ? 'alt' : 'main');
      expect(fields('q')).toMatchObject({ state: 'done', sources: '[]' });
    });

    it('can only use the reading tools of its profile', async () => {
      asked('q', 'Where is the lantern?', Date.now(), mine);
      await settled(answers('Here.'));
      const { options } = calls[0];
      expect(options.allowedTools).toEqual(ALLOWED[mine]);
      expect(options.tools).toEqual(mine === 'personal' ? ['WebSearch'] : []);
      expect(ALLOWED[mine].filter((t) => /send|post|create|update|delete|write|draft|reply|add|save/i.test(t))).toEqual(
        [],
      );
      const may = async (name: string) =>
        (await guard(mine)(name, {}, { signal: new AbortController().signal } as never))?.behavior;
      for (const name of [
        'mcp__claude_ai_Slack__slack_send_message',
        'mcp__claude_ai_Gmail__create_draft',
        'mcp__claude_ai_Google_Calendar__create_event',
        'mcp__claude_ai_Linear__save_issue',
        'mcp__claude_ai_Interactive_Brokers_IBKR__get_account_positions',
        'mcp__agentview__data_find',
        'Bash',
        'Read',
        'WebFetch',
      ])
        expect([name, await may(name)]).toEqual([name, 'deny']);
      const slack = await may('mcp__claude_ai_Slack__slack_read_channel');
      expect([slack, await may('WebSearch')]).toEqual(mine === 'work' ? ['allow', 'deny'] : ['deny', 'allow']);
    });

    it('reaches no finance data and points a money question to Finance without a run', async () => {
      expect(otherServers(mine, ['claude_ai_Gmail', 'claude_ai_Interactive_Brokers_IBKR'])).toEqual([
        'mcp__claude_ai_Interactive_Brokers_IBKR',
      ]);
      expect(lookupTools(db, mine).map((t) => t.name)).toEqual(['search', 'list', 'read']);
      asked('q', 'What is my portfolio worth?', Date.now(), mine);
      await settled(answers('Never.'));
      expect(calls).toHaveLength(0);
      expect(JSON.parse(String(fields('q').sources))).toEqual([
        { type: 'finance', id: null, title: 'Finance', url: null },
      ]);
      asked('q2', 'Where is the lantern?', Date.now(), mine);
      await settled(answers('Here.'));
      expect(calls[0].options.disallowedTools).toContain('mcp__claude_ai_Interactive_Brokers_IBKR');
    });
  });

it('finds a task that was finished long ago', () => {
  const at = new Date(2024, 2, 5, 9).getTime();
  put('items', 'old', 'work', { title: 'Order the winter jackets', status: 'done' }, at);
  put('items', 'new', 'work', { title: 'Order brake pads', status: 'done' }, at + 900 * DAY);
  const line = 'task old: Order the winter jackets (done, done 2024-03-05 09:00)';
  expect(search(db, 'work', 'winter jackets')).toBe(line);
  expect(list(db, 'work', 'done_tasks', { from: '2024-03-01', to: '2024-03-31' })).toBe(line);
});

it('lists tasks and meetings by day and reads a long transcript on', () => {
  const at = new Date(2026, 10, 2, 9).getTime();
  put('items', 'a', 'work', { title: 'Call Ada', status: 'open', at });
  put('items', 'b', 'work', { title: 'Any day', status: 'open' });
  put('items', 'c', 'work', { title: 'Shipped', status: 'done' }, at);
  put('meetings', 'm', 'work', { title: 'Sync', starts_at: at + DAY, decisions: '["Go"]', people: '["Ada"]' });
  const day = { from: '2026-11-02', to: '2026-11-02' };
  expect(list(db, 'work', 'open_tasks', day)).toBe('task a: Call Ada (open, for 2026-11-02 09:00)');
  expect(list(db, 'work', 'done_tasks', day)).toContain('task c: Shipped');
  expect(list(db, 'work', 'meetings', day)).toBe('');
  expect(list(db, 'work', 'meetings')).toBe('meeting m: Sync (2026-11-03 09:00)');
  expect(search(db, 'work', 'what about Ada')).toContain('task a');
  put('meetings', 'm', 'work', { notes: 'n'.repeat(40_000) }, Date.now());
  expect(read(db, 'work', 'meeting', 'm')).toContain('Read on with from 30000');
  expect(read(db, 'work', 'meeting', 'm', 30_000)).toContain('Decisions:\nGo');
  expect(titleOf(db, 'personal', 'meeting', 'm')).toBeNull();
  expect(nextQuestion(db, 'work')).toBeNull();
});
