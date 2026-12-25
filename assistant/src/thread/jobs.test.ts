import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { markLimited } from '../../../server/src/agent/claude/accounts.js';
import { HOUR, MIN } from '../../../shared/time.js';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import { openDb, type Profile } from '../core/db.js';
import { applyChanges, type Change, exchange, pullChanges } from '../core/sync.js';
import { runDue } from '../jobs/jobs.js';
import type { AnswerDeps } from './answer.js';
import { type JobCard, newCard, type RoutineCard, whenWords } from './card.js';
import { JOB_ALLOWED } from './jobRun.js';
import { JOB_MS, jobRunner } from './jobs.js';
import { keepPhoto } from './photos.js';
import { routineTaps } from './routines.js';
import { answerer } from './thread.js';
import { guard } from './tools.js';

type Options = Parameters<AnswerDeps['ask']>[2];
type Handlers = Record<string, { handler: (a: unknown, extra: unknown) => Promise<{ content: { text: string }[] }> }>;
type Call = {
  account: string;
  prompt: unknown;
  options: Options;
  ms: number;
  signal: AbortSignal;
  tool: (name: string, input: unknown) => Promise<string>;
};
type Script = (call: Call) => AsyncGenerator<unknown>;

const limits = path.join(process.env.AGENTVIEW_LIMITS_DIR ?? '', 'limits.json');
let db: Database;
let calls: Call[];

beforeEach(() => {
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']) stubEnv(key, undefined);
  for (const dir of [process.env.AGENTVIEW_ALT_CLAUDE ?? '', process.env.CLAUDE_CONFIG_DIR ?? '']) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: {} }));
  }
  db = openDb(':memory:');
  calls = [];
});
afterEach(() => {
  unstubAllEnvs();
  rmSync(limits, { force: true });
  db.close();
});

const says = (result: string) => ({ type: 'result', subtype: 'success', is_error: false, result });
const toolResult = (content = 'ok') => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', content }] },
});
const answers = (text: string): Script =>
  async function* () {
    yield says(text);
  };

function fake(script: Script) {
  const ask = (account: string, prompt: unknown, options: Options, ms: number, _job: unknown, signal: AbortSignal) => {
    const { codex } = options.mcpServers as unknown as { codex: { instance: { _registeredTools: Handlers } } };
    const tools = codex.instance._registeredTools;
    const tool = async (name: string, input: unknown) => (await tools[name].handler(input, {})).content[0].text;
    const call = { account, prompt, options, ms, signal, tool };
    calls.push(call);
    return script(call);
  };
  const servers = async () => ['claude_ai_Slack', 'claude_ai_Interactive_Brokers_IBKR'];
  return { ask, servers, verify: async () => true } as unknown as AnswerDeps;
}

const push = (id: string, fields: Change['fields'], profile: Profile = 'work', t = Date.now()) =>
  exchange(db, 0, [{ table: 'thread', id, profile, updated_at: t, fields }]);
const row = (id: string, table = 'thread') =>
  pullChanges(db, 0).changes.find((c) => c.table === table && c.id === id && !c.deleted);
const fields = (id: string) => row(id)?.fields ?? {};
// A tap on the phone, timed after what it saw.
const tap = (id: string, f: Change['fields']) => {
  const r = row(id);
  push(id, f, r?.profile, Math.max(Date.now(), ...Object.values(r?.field_times ?? {})) + 1);
};
const card = (id: string) => JSON.parse(String(fields(id).step)) as JobCard;
const job = (id: string, profile: Profile = 'work', more: Partial<JobCard> = {}) =>
  push(
    id,
    {
      kind: 'job',
      text: 'Compare the three venues',
      at: Date.now() - 10,
      state: 'asked',
      step: JSON.stringify({ ...newCard('Comparing venues', ['Read', 'Compare']), ...more }),
    },
    profile,
    Date.now() - 10,
  );
const start = (script: Script, opts = {}) => jobRunner(() => db, fake(script), { grace: 5, ...opts });
const settled = async (script: Script, opts = {}) => {
  const j = start(script, opts);
  j.wake();
  await j.idle();
};
const until = async (test: () => boolean) => {
  for (let i = 0; i < 200 && !test(); i++) await Bun.sleep(1);
  expect(test()).toBe(true);
};
const aborted = (signal: AbortSignal) =>
  new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r())));
const asks = (notes = 'Harbour Hall fits.'): Script =>
  async function* ({ tool }) {
    await tool('ask_me', { question: 'Leave Garden House out?', choices: ['Leave it out', 'Draft the mail'], notes });
    yield toolResult('see https://example.com/harbour');
    yield says('Never saved.');
  };
const question = async (text: string, script: Script) => {
  push('q', { kind: 'question', text, at: Date.now(), state: 'asked' });
  let handed = 0;
  const a = answerer(() => db, fake(script), { grace: 5, handed: () => handed++ });
  a.wake();
  await a.idle();
  return handed;
};

describe('a question that needs longer', () => {
  it('becomes a job in the same row, and the job is woken', async () => {
    const handed = await question('Compare the three venues', async function* ({ tool }) {
      await tool('start_job', { title: 'Comparing venues', steps: ['Read', 'Compare'] });
      yield toolResult();
      yield says('Never saved.');
    });
    expect(handed).toBe(1);
    expect(fields('q')).toMatchObject({ kind: 'job', state: 'asked', text: 'Compare the three venues', answer: null });
    await settled(answers('Harbour Hall fits best.'));
    expect(fields('q')).toMatchObject({ kind: 'job', state: 'done', answer: 'Harbour Hall fits best.' });
    expect(pullChanges(db, 0).changes.filter((c) => c.table === 'thread')).toHaveLength(1);
  });

  it('offers code as a session and runs nothing', async () => {
    await question('Fix the login page', async function* ({ tool }) {
      await tool('offer_session', { title: 'Fix the login page', prompt: 'Fix it.' });
      yield toolResult();
    });
    expect(fields('q')).toMatchObject({ kind: 'job', state: 'done' });
    expect(card('q').session).toEqual({ title: 'Fix the login page', prompt: 'Fix it.' });
    await settled(answers('Never.'));
    expect(calls).toHaveLength(1);
  });
});

describe('a job', () => {
  it('shows its steps on the way and keeps the result with its sources', async () => {
    job('j');
    let seen: JobCard | null = null;
    await settled(async function* ({ tool }) {
      yield { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__claude_ai_Slack__x' }] } };
      await tool('show_steps', {
        steps: [
          { text: 'Read', done: true },
          { text: 'Compare', done: false },
        ],
      });
      seen = card('j');
      expect(fields('j')).toMatchObject({ state: 'answering', tries: 1 });
      yield toolResult('https://example.com/harbour');
      await tool('name_sources', { sources: [{ type: 'link', url: 'https://example.com/harbour', title: 'Harbour' }] });
      yield says('Harbour Hall.');
    });
    expect(seen).toMatchObject({ title: 'Comparing venues', now: 'Looking in Slack…', steps: [{ done: true }, {}] });
    expect(fields('j')).toMatchObject({ state: 'done', answer: 'Harbour Hall.', error: null });
    expect(JSON.parse(String(fields('j').sources))).toHaveLength(1);
    expect(card('j')).toMatchObject({ now: null, ended_at: expect.any(Number) });
    expect(calls[0]).toMatchObject({ account: 'alt', ms: JOB_MS });
  });

  it('waits for an answer, also over a restart, and goes on from its notes', async () => {
    job('j');
    await settled(asks('Harbour Hall fits, https://example.com/harbour and https://example.com/made-up'));
    expect(fields('j')).toMatchObject({ state: 'waiting', answer: null });
    expect(card('j').ask).toEqual({ text: 'Leave Garden House out?', choices: ['Leave it out', 'Draft the mail'] });
    await settled(answers('Never.'));
    expect(calls).toHaveLength(1);

    tap('j', { state: 'asked', answer: 'Ask them for a smaller room' });
    await settled(async function* ({ tool }) {
      await tool('name_sources', {
        sources: ['harbour', 'made-up'].map((p) => ({ type: 'link', url: `https://example.com/${p}` })),
      });
      yield says('Here.');
    });
    expect(calls[1].prompt).toContain('Harbour Hall fits');
    expect(calls[1].prompt).toContain('I answered: Ask them for a smaller room');
    expect(calls[1].ms).toBeLessThanOrEqual(JOB_MS);
    expect(fields('j')).toMatchObject({ state: 'done', answer: 'Here.' });
    expect(card('j')).toMatchObject({ ask: null, said: [{ reply: 'Ask them for a smaller room' }] });
    expect(String(fields('j').sources)).not.toContain('made-up');
    expect(JSON.parse(String(fields('j').sources))).toHaveLength(1);
  });

  it('looks at the photo of an answer, and says so when it is gone', async () => {
    job('j');
    await settled(asks());
    const data = Buffer.from('shelf').toString('base64');
    const name = await keepPhoto(data, 'image/jpeg');
    const gone = '00000000-0000-4000-8000-000000000000.jpg';
    tap('j', { state: 'asked', answer: `This lock [Image: ${name}] [Image: ${gone}] [Image: ../assistant.db]` });
    await settled(answers('Here.'));
    const [words, , image] = calls[1].prompt as Record<string, unknown>[];
    expect(words.text).toContain(
      'This lock (Photo 1, below) (a photo that could not be opened) [Image: ../assistant.db]',
    );
    expect(image).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });
    expect(calls[1].prompt).toHaveLength(3);
    expect(fields('j')).toMatchObject({ state: 'done', answer: 'Here.' });
  });

  it('asks again after Stop and Try again at its question, without a run', async () => {
    job('j');
    await settled(asks());
    tap('j', { state: 'stopped' });
    await settled(answers('Never.'));
    expect(fields('j').state).toBe('stopped');
    tap('j', { state: 'asked' });
    await settled(answers('Never.'));
    expect(calls).toHaveLength(1);
    expect(fields('j').state).toBe('waiting');
  });

  it('chooses itself when its time is nearly used up', async () => {
    job('j', 'work', { ask: { text: 'Which?', choices: [] }, spent: JOB_MS - 4 * MIN });
    tap('j', { state: 'asked', answer: 'The first' });
    let said = '';
    await settled(async function* ({ tool, ms }) {
      expect(ms).toBe(4 * MIN);
      said = await tool('ask_me', { question: 'And now?', choices: [], notes: '' });
      yield says('Here.');
    });
    expect(said).toContain('Choose yourself');
    expect(fields('j').state).toBe('done');
  });

  it('stops, also from a phone whose clock is behind, and saves nothing after that', async () => {
    const phone = Date.now() - 5 * MIN;
    push('j', { kind: 'job', text: 'Compare', at: phone, state: 'asked', step: null }, 'work', phone);
    const j = start(async function* ({ signal, tool }) {
      await aborted(signal);
      await tool('show_steps', { steps: [{ text: 'Late', done: true }] });
      yield says('Too late.');
    });
    j.wake();
    await until(() => calls.length === 1);
    push('j', { state: 'stopped' }, 'work', phone + 2000);
    j.wake();
    await j.idle();
    expect(fields('j')).toMatchObject({ state: 'stopped', answer: null });
    expect(card('j').steps).toEqual([]);
  });

  it('fails after 20 minutes', async () => {
    expect(JOB_MS).toBe(20 * MIN);
    job('j');
    await settled(
      async function* ({ signal }) {
        await aborted(signal);
        yield says('Too late.');
      },
      { limit: 5 },
    );
    expect(fields('j')).toMatchObject({ state: 'failed', answer: null });
    expect(fields('j').error).toContain('20 minutes');
  });

  it('runs once more after a restart cut it off, and fails after the second', async () => {
    job('j');
    const never: Script = async function* ({ signal }) {
      await aborted(signal);
      yield says('Late.');
    };
    // Each runner stands for a hub that stops while the job runs.
    const hubs = [start(never), start(never)];
    for (const [i, hub] of hubs.entries()) {
      hub.wake();
      await until(() => calls.length === i + 1);
      expect(fields('j')).toMatchObject({ state: 'answering', tries: i + 1 });
    }
    await settled(answers('Never.'));
    expect(calls).toHaveLength(2);
    expect(fields('j')).toMatchObject({ state: 'failed', error: 'Mordin was restarted twice during this job.' });
    for (const hub of hubs) hub.wake();
    await Promise.all(hubs.map((h) => h.idle()));
  });

  it('is refused at the usage limit, with the time it ends', async () => {
    const end = Date.now() + HOUR;
    markLimited('alt', end);
    job('j');
    await settled(answers('Never.'));
    expect(calls).toHaveLength(0);
    expect(fields('j')).toMatchObject({ state: 'failed', until: end });
  });
});

for (const [mine, other] of [
  ['work', 'personal'],
  ['personal', 'work'],
] as [Profile, Profile][])
  it(`a ${mine} job has no write tool and gets nothing of ${other}`, async () => {
    for (const p of [mine, other]) {
      applyChanges(db, [
        { table: 'items', id: p, profile: p, updated_at: 1, fields: { title: `Lantern ${p}`, status: 'open' } },
      ]);
      push(`old-${p}`, { kind: 'job', text: `Old ${p}`, answer: p, state: 'done', at: Date.now() - 20 }, p);
    }
    job('j', mine);
    let found = '';
    await settled(async function* ({ tool }) {
      found = await tool('search', { query: 'lantern', profile: other });
      yield says('Here.');
    });
    const { account, prompt, options } = calls[0];
    expect(found).toContain(`Lantern ${mine}`);
    expect(prompt).toContain(`Old ${mine}`);
    expect([found, prompt, String(options.systemPrompt)].join('\n')).not.toContain(other);
    expect(account).toBe(mine === 'work' ? 'alt' : 'main');
    expect(options.allowedTools).toEqual(JOB_ALLOWED[mine]);
    expect(options.tools).toEqual(mine === 'personal' ? ['WebSearch'] : []);
    expect(options.disallowedTools).toContain('mcp__claude_ai_Interactive_Brokers_IBKR');
    expect(
      JOB_ALLOWED[mine].filter((t) => /send|post|create|update|delete|write|draft|reply|add|save/i.test(t)),
    ).toEqual([]);
    const may = async (name: string) =>
      (await guard(mine, JOB_ALLOWED)(name, {}, { signal: new AbortController().signal } as never))?.behavior;
    for (const name of [
      'mcp__claude_ai_Slack__slack_send_message',
      'mcp__claude_ai_Gmail__create_draft',
      'mcp__claude_ai_Google_Calendar__create_event',
      'mcp__claude_ai_Linear__save_issue',
      'mcp__codex__start_job',
      'mcp__codex__propose_routine',
      'Bash',
      'Write',
    ])
      expect([name, await may(name)]).toEqual([name, 'deny']);
    expect(await may('mcp__codex__show_steps')).toBe('allow');
  });

describe('a routine from the thread', () => {
  const routines = () => pullChanges(db, 0).changes.filter((c) => c.table === 'jobs');
  const propose = (schedule = 'weekly mon 09:00') =>
    question('Every Monday check the disk', async function* ({ tool }) {
      const input = { name: 'Check disk space', prompt: 'Check the disk.', tells: 'found' };
      expect(await tool('propose_routine', { ...input, schedule: 'some day' })).toContain('never runs');
      await tool('propose_routine', { ...input, schedule });
      yield toolResult();
    });

  it('is only a proposal until Start, and is then saved once', async () => {
    await propose();
    expect(fields('q')).toMatchObject({ kind: 'routine', state: 'proposed', item_id: null });
    expect(JSON.parse(String(fields('q').step)) as RoutineCard).toEqual({
      name: 'Check disk space',
      prompt: 'Check the disk.',
      schedule: 'weekly mon 09:00',
      when: 'Every Monday 09:00',
      quiet: 1,
      tells: 'Tells you only when it finds something',
    });
    routineTaps(db);
    expect(routines()).toEqual([]);
    tap('q', { state: 'stopped' });
    routineTaps(db);
    expect(routines()).toEqual([]);

    tap('q', { state: 'started' });
    routineTaps(db);
    routineTaps(db);
    expect(routines()).toHaveLength(1);
    expect(routines()[0]).toMatchObject({
      id: 'thread:q',
      profile: 'work',
      fields: { name: 'Check disk space', schedule: 'weekly mon 09:00', quiet: 1, enabled: 1 },
    });
    expect(fields('q')).toMatchObject({ state: 'started', item_id: 'thread:q' });
  });

  it('is left to the form when Change saved it', async () => {
    await propose();
    tap('q', { state: 'started', item_id: 'from-the-form' });
    routineTaps(db);
    expect(routines()).toEqual([]);
  });

  it('says so when its only time has passed', async () => {
    await propose('once 2099-01-02 09:00');
    tap('q', { state: 'started' });
    routineTaps(db, new Date(2100, 0, 1).getTime());
    expect(routines()).toEqual([]);
    expect(fields('q').state).toBe('failed');
  });

  it('gives one row when it finds something or fails, and Try again runs it', async () => {
    const id = 'routine:r';
    const put = (f: Change['fields']) =>
      applyChanges(db, [{ table: 'jobs', id: 'r', profile: 'work', updated_at: Date.now(), fields: f }]);
    put({ name: 'Check disk space', schedule: 'weekly mon 09:00', prompt: 'x', quiet: 1, enabled: 1 });
    const run = async (result: string | Error, due = true) => {
      if (due) tapDue();
      await runDue(
        db,
        Date.now(),
        async () => {
          if (result instanceof Error) throw result;
          return { result, added: [], notified: false, cost: null };
        },
        async () => true,
        async () => {
          // No Slack command to answer.
        },
      );
    };
    const tapDue = () => {
      const t = Math.max(Date.now(), (row('r', 'jobs')?.field_times.next_run_at ?? 0) + 1);
      applyChanges(db, [
        { table: 'jobs', id: 'r', profile: 'work', updated_at: t, fields: { next_run_at: Date.now() - 1 } },
      ]);
    };
    await run('NOTHING NEW');
    expect(row(id)).toBeUndefined();
    await run('38 GB free.');
    expect(fields(id)).toMatchObject({
      kind: 'routine_run',
      text: 'Check disk space',
      state: 'done',
      answer: '38 GB free.',
      item_id: 'r',
    });
    await run(new Error('Could not reach the Mac'));
    expect(fields(id)).toMatchObject({ state: 'failed', error: 'Could not reach the Mac', answer: null });

    tap(id, { state: 'asked' });
    routineTaps(db);
    expect(fields(id)).toMatchObject({ state: 'answering', error: null });
    await run('NOTHING NEW', false);
    expect(fields(id)).toMatchObject({ state: 'done', error: null });
    expect(pullChanges(db, 0).changes.filter((c) => c.fields.kind === 'routine_run')).toHaveLength(1);
  });

  it('cannot be tried again once it is deleted', () => {
    push('routine:x', { kind: 'routine_run', text: 'Gone', item_id: 'x', state: 'asked' });
    routineTaps(db);
    expect(fields('routine:x')).toMatchObject({ state: 'failed', error: 'This routine was deleted.' });
  });

  it('has its time in words', () => {
    const now = new Date(2026, 9, 26).getTime();
    expect(
      ['hourly', 'daily 07:30', 'weekdays 08:00', 'once 2026-11-02 09:00', '*/15 * * * *'].map((s) =>
        whenWords(s, now),
      ),
    ).toEqual(['Every hour', 'Every day 07:30', 'Weekdays 08:00', 'Once, Monday 2 November 09:00', null]);
  });
});
