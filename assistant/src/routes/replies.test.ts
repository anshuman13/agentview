import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { markLimited } from '../../../server/src/agent/claude/accounts.js';
import { HOUR } from '../../../shared/time.js';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import { replyInput } from '../calendar/mailReply.js';
import { openDb, type Profile } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { runJob } from '../jobs/jobs.js';
import type { AnswerDeps } from '../thread/answer.js';
import { Reply } from './http.js';
import { replyRoutes } from './replies.js';

const GMAIL = 'mcp__claude_ai_Gmail__';
const THREAD = '19a0c0ffee000001';
const NEWEST = '19a0c0ffee000002';
const DRAFT = 'Monday 11 January works. I will send the plan on Friday.';
const MOVED = 'Monday 18 January works. I will send the plan on Friday.';

type Handlers = Record<string, { handler: (a: unknown, extra: unknown) => Promise<unknown> }>;
type Call = {
  account: string;
  prompt: string;
  options: Options;
  tool: (name: string, input: unknown) => Promise<unknown>;
  use: (name: string, input: Record<string, unknown>, id?: string) => Promise<Record<string, unknown> | null>;
};
type Script = (call: Call) => AsyncGenerator<unknown>;

const signIn = (dir = '') => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: {} }));
};

let db: Database;
let calls: Call[];

beforeEach(() => {
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']) stubEnv(key, undefined);
  signIn(process.env.AGENTVIEW_ALT_CLAUDE);
  signIn(process.env.CLAUDE_CONFIG_DIR);
  db = openDb(':memory:');
  calls = [];
  for (const profile of ['work', 'personal'] as const) mail(profile, `gmail:${THREAD}`);
});
afterEach(() => {
  unstubAllEnvs();
  rmSync(path.join(process.env.AGENTVIEW_LIMITS_DIR ?? '', 'limits.json'), { force: true });
  db.close();
});

const mail = (profile: Profile, id: string, source = 'gmail') =>
  applyChanges(db, [
    {
      table: 'items',
      id,
      profile,
      updated_at: Date.now() - 10,
      fields: {
        title: `Reply to Ada ${profile}`,
        text: 'Can it start?',
        people: 'Ada',
        source,
        status: 'open',
        draft: DRAFT,
      },
    },
  ]);
const item = (profile: Profile = 'work', id = `gmail:${THREAD}`) =>
  db.prepare('SELECT status, draft FROM items WHERE profile = ? AND id = ?').get(profile, id);

async function call(route: string, body: unknown, script: Script) {
  const ask = (account: string, prompt: string, options: Options) => {
    const { codex } = options.mcpServers as unknown as { codex: { instance: { _registeredTools: Handlers } } };
    const c: Call = {
      account,
      prompt,
      options,
      tool: (name, input) => codex.instance._registeredTools[name].handler(input, {}),
      use: async (name, input, toolUseID = 'use') => {
        const r = await options.canUseTool?.(name, input, { signal: new AbortController().signal, toolUseID } as never);
        return r?.behavior === 'allow' ? (r.updatedInput ?? null) : null;
      },
    };
    calls.push(c);
    return script(c);
  };
  const deps = {
    ask,
    servers: async () => ['claude_ai_Slack', 'claude_ai_Gmail', 'claude_ai_Linear'],
    verify: async () => true,
  } as unknown as AnswerDeps;
  const res = new Reply();
  const url = new URL(`http://hub${route}`);
  const req = new Request(url, { method: 'POST', body: JSON.stringify(body) });
  await replyRoutes(deps)[`POST ${route}`]({ req, res, url, device: 'test', getDb: () => db });
  const r = await res.response;
  return { status: r.status, body: await r.json() };
}

// biome-ignore lint/correctness/useYield: a run that must not start
const never: Script = async function* () {
  throw new Error('No run expected');
};
const init = (...tools: string[]) => ({ type: 'system', subtype: 'init', tools: tools.map((t) => GMAIL + t) });
const result = (id: string, text: string, is_error = false) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, is_error, content: [{ type: 'text', text }] }] },
});
const ended = { type: 'result', subtype: 'success', is_error: false, result: 'Done.' };

describe('changing a draft by writing', () => {
  const change = (text: string, script: Script, profile: Profile = 'work') =>
    call('/draft/change', { profile, id: `gmail:${THREAD}`, draft: DRAFT, text }, script);
  const moved: Script = async function* ({ tool }) {
    await tool('save_draft', { draft: MOVED, note: 'Changed\nthe date' });
    yield ended;
  };

  it('gives the new text and one line on what changed, and saves and sends nothing', async () => {
    expect(await change('make it the 18th', moved)).toEqual({
      status: 200,
      body: { kind: 'changed', draft: MOVED, note: 'Changed the date' },
    });
    expect(calls[0].prompt).toContain(DRAFT);
    expect(calls[0].prompt).toContain('make it the 18th');
    expect(item()).toEqual({ status: 'open', draft: DRAFT });
  });

  it('works on a Slack draft too, and not on a closed or unknown one', async () => {
    mail('work', 'slack-1', 'slack');
    const body = { profile: 'work', id: 'slack-1', draft: DRAFT, text: 'make it the 18th' };
    expect((await call('/draft/change', body, moved)).body.kind).toBe('changed');
    applyChanges(db, [
      { table: 'items', id: 'slack-1', profile: 'work', updated_at: Date.now(), fields: { status: 'done' } },
    ]);
    expect((await call('/draft/change', body, never)).status).toBe(404);
    expect((await call('/draft/change', { ...body, id: 'nope' }, never)).status).toBe(404);
    expect((await call('/draft/change', { ...body, draft: '' }, never)).status).toBe(400);
  });

  for (const kind of ['question', 'task'])
    it(`says when the text is a ${kind}`, async () => {
      const r = await change('something else', async function* ({ tool }) {
        await tool('not_a_change', { kind });
        yield ended;
      });
      expect(r).toEqual({ status: 200, body: { kind } });
    });

  it('sends a question about my money on without a run', async () => {
    expect((await change('What is my portfolio worth?', never)).body).toEqual({ kind: 'question' });
  });

  it('fails when nothing changed', async () => {
    const r = await change('hm', async function* () {
      yield ended;
    });
    expect(r).toMatchObject({ status: 502, body: { error: 'Mordin did not change the draft. Say it another way.' } });
  });

  for (const [mine, other, account] of [
    ['work', 'personal', 'alt'],
    ['personal', 'work', 'main'],
  ] as [Profile, Profile, string][])
    it(`reads only ${mine} data, on its own account and with no connector`, async () => {
      let found = '';
      await change(
        'make it the 18th',
        async function* (c) {
          found = JSON.stringify(await c.tool('search', { query: 'Ada' }));
          for (const name of [
            `${GMAIL}reply`,
            `${GMAIL}get_thread`,
            'mcp__claude_ai_Slack__slack_send_message',
            'Bash',
          ])
            expect(await c.use(name, {})).toBeNull();
          yield* moved(c);
        },
        mine,
      );
      expect(found + calls[0].prompt).toContain(`Reply to Ada ${mine}`);
      expect(found + calls[0].prompt).not.toContain(`Reply to Ada ${other}`);
      expect(calls[0].account).toBe(account);
      expect(calls[0].options.tools).toEqual([]);
      expect(calls[0].options.disallowedTools).toEqual([
        'mcp__claude_ai_Slack',
        'mcp__claude_ai_Gmail',
        'mcp__claude_ai_Linear',
      ]);
    });

  it('starts no run at the usage limit, with API credentials or signed out', async () => {
    const until = Date.now() + HOUR;
    markLimited('alt', until);
    expect(await change('x', never)).toEqual({
      status: 502,
      body: { error: 'The work Claude account is at its usage limit.', until },
    });
    stubEnv('ANTHROPIC_API_KEY', 'x');
    expect((await change('x', never, 'personal')).body.error).toContain('API credentials');
    unstubAllEnvs();
    stubEnv('ANTHROPIC_API_KEY', undefined);
    rmSync(path.join(process.env.CLAUDE_CONFIG_DIR ?? '', '.claude.json'));
    expect((await change('x', never, 'personal')).body.error).toContain('not signed in');
    expect(calls).toHaveLength(0);
  });
});

describe('sending a mail reply', () => {
  const send = (script: Script, text = MOVED, profile: Profile = 'work') =>
    call('/gmail/reply', { profile, id: `gmail:${THREAD}`, text }, script);
  let out: Record<string, unknown>[];
  beforeEach(() => {
    out = [];
  });
  // A connector whose thread holds one message from Ada and what was sent before.
  const gmail = (answer: (id: string) => unknown[], before = ''): Script =>
    async function* ({ use }) {
      yield init('get_thread', 'reply');
      expect(await use(`${GMAIL}reply`, { messageId: NEWEST, body: MOVED })).toBeNull();
      expect(await use(`${GMAIL}get_thread`, { threadId: '19a0c0ffee999999' })).toBeNull();
      expect(await use(`${GMAIL}get_thread`, { threadId: THREAD }, 'read')).not.toBeNull();
      yield result('read', JSON.stringify({ messages: [{ id: NEWEST, body: 'Can it start?' }, { body: before }] }));
      const input = await use(`${GMAIL}reply`, { messageId: NEWEST, body: `${MOVED}\n` }, 'send');
      if (input) out.push(input);
      expect(await use(`${GMAIL}reply`, { messageId: NEWEST, body: MOVED }, 'again')).toBeNull();
      yield* answer('send');
      yield ended;
    };
  const works = gmail((id) => [result(id, '{"id":"19a0c0ffee000003"}')]);

  for (const [profile, account] of [
    ['work', 'alt'],
    ['personal', 'main'],
  ] as [Profile, string][])
    it(`answers in the mail's own thread from the ${profile} account it came to`, async () => {
      const r = await send(works, MOVED, profile);
      expect(r).toEqual({
        status: 200,
        body: { status: 'sent', url: `https://mail.google.com/mail/u/0/#all/${THREAD}`, at: expect.any(Number) },
      });
      expect(out).toEqual([{ messageId: NEWEST, body: MOVED }]);
      expect(calls.map((c) => c.account)).toEqual([account]);
      expect(item(profile)).toEqual({ status: 'done', draft: MOVED });
      expect(item(profile === 'work' ? 'personal' : 'work')).toEqual({ status: 'open', draft: DRAFT });
    });

  it('sends once when Send comes twice, at the same time or later', async () => {
    const [a, b] = await Promise.all([send(works), send(works)]);
    const c = await send(never);
    expect([a.body.status, b, c]).toEqual(['sent', a, a]);
    expect(out).toHaveLength(1);
    expect((await send(never, 'Another text')).status).toBe(404);
  });

  it('looks in the thread first when a cut-off run may have sent it', async () => {
    const cut = await send(gmail(() => []));
    expect(cut).toMatchObject({ status: 502, body: { error: expect.stringContaining('may have gone out') } });
    expect(item()).toEqual({ status: 'open', draft: DRAFT });
    const again = await send(async function* ({ use }) {
      yield init('get_thread', 'reply');
      await use(`${GMAIL}get_thread`, { threadId: THREAD }, 'read');
      yield result('read', JSON.stringify({ messages: [{ id: NEWEST, body: MOVED.replace('. ', '.\n') }] }));
      throw new Error('It should have stopped');
    });
    expect(again.body.status).toBe('sent');
    expect(out).toHaveLength(1);
  });

  it('warns once before another text follows one that may have gone out', async () => {
    await send(gmail(() => []));
    expect((await send(never, 'Another text')).body.error).toContain('An earlier reply may have gone out');
  });

  it('says in one line that the permission to send is missing, and sends nothing', async () => {
    const refusal = {
      status: 403,
      body: { error: 'The work Gmail connection may not send mail, so nothing was sent.', until: null },
    };
    const readOnly = await send(async function* () {
      yield init('get_thread');
      throw new Error('It should have stopped');
    });
    expect(readOnly).toEqual(refusal);
    expect(await send(gmail((id) => [result(id, 'Request had insufficient authentication scopes.', true)]))).toEqual(
      refusal,
    );
    expect(item()).toEqual({ status: 'open', draft: DRAFT });
    out = [];
    expect((await send(works)).body.status).toBe('sent');
    expect(out).toHaveLength(1);
  });

  it('sends nothing when the thread was answered or changed since', async () => {
    const stops = (why: string): Script =>
      async function* ({ tool, use }) {
        yield init('get_thread', 'reply');
        await tool('not_sent', { why });
        expect(await use(`${GMAIL}reply`, { messageId: NEWEST, body: MOVED })).toBeNull();
        yield ended;
      };
    expect((await send(stops('changed'))).body).toMatchObject({ status: 'changed', at: null });
    expect(item()).toEqual({ status: 'open', draft: DRAFT });
    expect((await send(stops('answered'))).body.status).toBe('answered');
    expect(item()).toEqual({ status: 'done', draft: DRAFT });
  });

  it('needs the text I saw', async () => {
    const body = { profile: 'work', id: `gmail:${THREAD}` };
    expect((await call('/gmail/reply', body, never)).status).toBe(400);
  });

  it('gives the connector the exact text, a message of the thread and nothing else', () => {
    const ok = { messageId: NEWEST, body: 'Yes.' };
    const read = JSON.stringify({ id: NEWEST });
    expect(replyInput({ ...ok, body: 'Yes ', cc: [], html: false }, 'Yes.', read)).toEqual({
      ...ok,
      cc: [],
      html: false,
    });
    for (const bad of [
      { ...ok, body: 'Yes, and more.' },
      { ...ok, messageId: '19a0c0ffee999999' },
      { ...ok, cc: ['ada@example.com'] },
      { ...ok, to: 'ada@example.com' },
      { ...ok, replyAll: true },
      { body: 'Yes.' },
    ])
      expect(replyInput(bad, 'Yes.', read)).toBeNull();
  });
});

describe('no path but the Send route sends a reply', () => {
  const src = path.join(import.meta.dir, '..');
  const files = [...new Bun.Glob('**/*.ts').scanSync(src)].filter((f) => !f.endsWith('.test.ts'));
  const having = (pattern: RegExp) => files.filter((f) => pattern.test(readFileSync(path.join(src, f), 'utf8'))).sort();

  it('in the code', () => {
    expect(having(/from '.*\/mailReply\.js'/)).toEqual(['routes/replies.ts']);
    expect(having(/__(reply|send_message|forward|create_draft|update_draft)\b/)).toEqual(['calendar/mailReply.ts']);
    expect(having(/\breplyNow\(/)).toEqual(['routes/tasks.ts', 'slack/autopilot.ts']);
    expect(having(/slack_send_message/)).toEqual(['slack/post.ts']);
    // Away mode, which you turn on yourself, and the answer to your own "bot" message post by themselves.
    // A question goes out by a tap on its own button only.
    expect(having(/from '.*\/post\.js'/)).toEqual(['slack/askFirst.ts', 'slack/autopilot.ts', 'slack/commands.ts']);
    expect(having(/from '.*\/askFirst\.js'/)).toEqual(['routes/tasks.ts']);
  });

  it('from a job', async () => {
    const job = { id: 'j', profile: 'work', name: 'Mail', prompt: 'Answer Ada', tools: null };
    const may: unknown[] = [];
    const query = async function* (_a: unknown, _p: unknown, options: Options) {
      for (const name of [`${GMAIL}reply`, `${GMAIL}send_message`, 'mcp__claude_ai_Slack__slack_send_message'])
        may.push((await options.canUseTool?.(name, {}, {} as never))?.behavior);
      yield { type: 'result', subtype: 'success', result: 'Done', total_cost_usd: 0 };
    };
    await runJob(db, job as never, async () => true, query as never);
    expect(may).toEqual(['deny', 'deny', 'deny']);
  });
});
