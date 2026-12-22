import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { STATE_DIR } from '../../config.js';
import { transcripts } from './journal.js';
import { nativeStrategy } from './strategy.js';
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { waitFor } from '../../../../testing.js';
import { AgentSession } from '../../session/session.js';
import { nativeDriver } from './driver.js';
import { nativeSettings } from './settings.js';
import { REPLY_RULES, STATUS_RULES } from '../tools/status.js';
import { limits, type RouterTools, type Message } from './turn.js';

const key = 'fake-openrouter-sentinel';
const selection = { id: 'sample/chat:free', billing: 'free' };
const data = [{ id: selection.id, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }];
const replies: Response[] = [];
const requests: { model: string; messages: Message[]; tools?: unknown }[] = [];
// The system message of each request, apart from the chat's own messages.
const systems: unknown[] = [];
const calls: string[] = [];
const tools: RouterTools = {
  schemas: [{ type: 'function', function: { name: 'read', parameters: {} } }],
  async run(call) {
    calls.push(call.id);
    return { isError: call.id === 'b', text: call.id === 'b' ? 'denied' : 'ok' };
  },
};
function script() {
  return spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(
      async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (url === 'https://openrouter.ai/api/v1/models') return Response.json({ data });
        expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
        expect(init?.redirect).toBe('error');
        expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${key}`);
        const { messages, ...body } = JSON.parse(String(init?.body));
        systems.push(messages[0]);
        requests.push({ ...body, messages: messages.slice(1) });
        const response = replies.shift();
        if (!response) throw new Error(key);
        return response;
      },
      { preconnect: fetch.preconnect },
    ),
  );
}
let api: ReturnType<typeof script>;
beforeEach(async () => {
  api = script();
  await nativeSettings.save({ key, selection });
});
afterEach(async () => {
  api.mockRestore();
  await nativeSettings.save({ key: null, selection: null });
  replies.length = requests.length = systems.length = calls.length = 0;
});
function frame(delta: unknown, finish_reason?: string) {
  return `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\r\n\r\n`;
}
const done = 'data: [DONE]\n\n';
const answer = () => new Response(frame({ content: 'yes' }, 'stop') + done);
function batch(second = 'b', end = '}') {
  const first = frame({
    content: 'å',
    tool_calls: [0, 1].map((index) => ({
      index,
      id: index ? second : 'a',
      function: { name: 'read', arguments: '{"n":' },
    })),
  });
  const last = frame(
    { tool_calls: [1, 0].map((index) => ({ index, function: { arguments: index + end } })) },
    'tool_calls',
  );
  const bytes = new TextEncoder().encode(first + last + done);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }),
  );
}
function chat(options: Partial<typeof limits> = {}, registry = tools) {
  const s = new AgentSession('/tmp', (host) => nativeDriver(host, registry, { ...limits, ...options }));
  s.sendPrompt('one');
  return s;
}
async function finish(s: AgentSession) {
  await waitFor(() => expect(s.state.session.running).toBe(false));
  const events = s.state.events;
  expect(JSON.stringify(events)).not.toContain(key);
  s.close();
  return events.filter((e) => e.kind === 'result');
}
test('interleaved calls finish in index order, denial returns once and steering queues once', async () => {
  replies.push(batch(), answer(), answer(), answer());
  const s = chat({ usd: 0, steps: 2 });
  await s.steer('two', 'second');
  await s.queueNext('three', 'third');
  await s.queueNext('three', 'third');
  expect(s.waiting.messages.map((m) => m.text)).toEqual(['two', 'three']);
  const results = await finish(s);
  expect(results.map((r) => r.text)).toEqual(['yes', 'yes', 'yes']);
  expect(results[0].costUsd).toBeNull();
  expect(calls).toEqual(['a', 'b']);
  expect(requests.map((r) => r.model)).toEqual(Array(4).fill(selection.id));
  expect(systems).toEqual(Array(4).fill({ role: 'system', content: `${STATUS_RULES} ${REPLY_RULES}` }));
  expect(requests[0]).toMatchObject({ provider: { allow_fallbacks: false, max_price: { prompt: 0, completion: 0 } } });
  expect(requests[1].messages.slice(-2)).toMatchObject([
    { tool_call_id: 'a', content: 'ok' },
    { tool_call_id: 'b', content: 'denied' },
  ]);
  expect(requests[3].messages.filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['one', 'two', 'three']);
  expect(s.state.events.filter((e) => e.kind === 'assistant').map((e) => e.text)).toEqual(['å', 'yes', 'yes', 'yes']);
});
test('invalid batches, missing terminator, auth and transport failures stop without replay', async () => {
  for (const response of [
    batch('a'),
    batch('b', ''),
    new Response(frame({ content: 'partial' }, 'stop')),
    new Response('data: bad\n\n'),
    new Response(key, { status: 401 }),
  ]) {
    replies.push(response);
    expect(await finish(chat())).toMatchObject([{ isError: true }]);
  }
  expect(await finish(chat())).toMatchObject([{ isError: true }]);
  expect(requests).toHaveLength(6);
  expect(calls).toEqual([]);
});
test('manual requests omit tools and cannot run calls or bypass a spend cap', async () => {
  await nativeSettings.save({ selection: { id: 'other/manual', billing: 'manual' } });
  replies.push(batch());
  expect(await finish(chat())).toMatchObject([{ isError: true }]);
  expect(requests[0].tools).toBeUndefined();
  expect(systems).toEqual([{ role: 'system', content: REPLY_RULES }]);
  expect(await finish(chat({ usd: 1 }))).toMatchObject([{ isError: true }]);
  expect(requests).toHaveLength(1);
  expect(calls).toEqual([]);
});
test('step, repeat, token, output and retry bounds', async () => {
  replies.push(
    batch(),
    batch(),
    answer(),
    answer(),
    new Response(null, { status: 429 }),
    new Response(null, { status: 429 }),
  );
  for (const bound of [{ steps: 1 }, { repeats: 0 }, { tokens: 1 }, { bytes: 2 }])
    expect(await finish(chat(bound))).toMatchObject([{ isError: true }]);
  expect(await finish(chat({ bytes: 3 }))).toMatchObject([{ isError: false }]);
  expect(await finish(chat({ retries: 1 }))).toMatchObject([
    { isError: true, text: 'OpenRouter is rate limiting. Try again in a minute.' },
  ]);
  expect(requests).toHaveLength(6);
  expect(calls).toEqual([]);
});
test('timeout and interrupt cancel the reader or backoff and release queued work', async () => {
  replies.push(new Response(new ReadableStream()));
  expect(await finish(chat({ ms: 30 }))).toMatchObject([{ text: 'OpenRouter took too long to answer. Try again.' }]);
  for (const stalled of [new Response(new ReadableStream()), new Response(null, { status: 429 })]) {
    replies.push(stalled, answer());
    const s = chat();
    await s.steer('next');
    await waitFor(() => expect(replies).toHaveLength(1));
    await s.driver.interrupt();
    expect(await finish(s)).toMatchObject([{ text: '' }, { text: 'yes' }]);
  }
});

test('reported zero cost survives the token boundary and over-budget usage fails', async () => {
  for (const input of [4999, 5000]) {
    const usage = { prompt_tokens: input, completion_tokens: 1, cost: 0 };
    replies.push(
      new Response(`${frame({ content: 'ok' }, 'stop')}data: ${JSON.stringify({ choices: [], usage })}\n\n${done}`),
    );
  }
  expect(await finish(chat({ tokens: 5000 }))).toMatchObject([{ costUsd: 0, tokens: { input: 4999, output: 1 } }]);
  expect(await finish(chat({ tokens: 5000 }))).toMatchObject([{ isError: true }]);
});

test('interrupt during a tool stops the batch and closes the started call', async () => {
  replies.push(batch());
  const s = chat(
    {},
    {
      ...tools,
      async run(call, signal) {
        calls.push(call.id);
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        return { text: 'cancelled', isError: true };
      },
    },
  );
  await waitFor(() => expect(calls).toEqual(['a']));
  await s.driver.interrupt();
  expect(await finish(s)).toHaveLength(1);
  expect(s.state.events.filter((e) => e.kind === 'tool_result')).toMatchObject([{ toolUseId: 'a', isError: true }]);
  expect(requests).toHaveLength(1);
});

async function reopen(id: string, fork = false) {
  const chat = new AgentSession('/tmp', nativeStrategy.driver('/tmp', id, fork), id);
  await chat.loadHistory();
  chat.start();
  return chat;
}

test('reopen preserves events and billing, forks and clear isolate subsequent turns', async () => {
  replies.push(batch(), answer(), answer(), answer());
  const s = chat();
  await finish(s);
  const id = s.state.session.sessionId ?? '';
  const original = await transcripts.read(id);
  expect(original).toEqual(
    s.state.events.filter((e) => ['user', 'assistant', 'tool_use', 'tool_result', 'result'].includes(e.kind)),
  );
  expect(await transcripts.rename(id, 'Saved')).toBe(true);
  expect(await transcripts.list()).toContainEqual(expect.objectContaining({ sessionId: id, title: 'Saved' }));
  await nativeSettings.save({ selection: null });
  const child = await reopen(id, true);
  expect(child.state.session.sessionId).not.toBe(id);
  child.sendPrompt('private fork');
  await finish(child);
  expect(requests[2].messages.filter((m) => m.role === 'tool')).toHaveLength(2);
  expect(await transcripts.read(id)).toEqual(original);
  const restored = await reopen(id);
  expect(restored.state.events.map((e) => e.id)).toEqual(original?.map((e) => e.id) ?? []);
  const tail = restored.view(2).events;
  expect(restored.before(tail[0].id, 2).events).toEqual(restored.state.events.slice(-4, -2));
  restored.sendPrompt('/clear');
  expect(restored.state.session.sessionId).not.toBe(id);
  restored.sendPrompt('fresh');
  await finish(restored);
  expect(requests[3].messages).toEqual([{ role: 'user', content: 'fresh' }]);
  expect(await transcripts.read(id)).toEqual(original);
});

test('a crash between intent and outcome requires review and never replays the operation', async () => {
  let snapshot = '';
  replies.push(batch(), answer());
  const s = chat(
    {},
    {
      ...tools,
      async run(call) {
        if (!snapshot) snapshot = readFileSync(transcripts.path(s.state.session.sessionId ?? '') ?? '', 'utf8');
        return { isError: false, text: call.id };
      },
    },
  );
  await finish(s);
  const id = s.state.session.sessionId ?? '';
  writeFileSync(transcripts.path(id) ?? '', snapshot);
  const restored = await reopen(id);
  expect(restored.state.events.at(-1)).toMatchObject({
    kind: 'result',
    isError: true,
    text: expect.stringContaining('Unknown tool outcome'),
  });
  restored.sendPrompt('queued');
  await finish(restored);
  expect(requests).toHaveLength(2);
  expect((await transcripts.read(id))?.filter((e) => e.kind === 'result')).toHaveLength(1);
  expect(() => nativeStrategy.driver('/tmp', id, true)(restored)).toThrow(/unknown tool outcome/);
});

test('small windows compact completed exchanges, preserve instructions and reject oversized input', async () => {
  replies.push(new Response(frame({ content: `needle${'x'.repeat(1400)}` }, 'stop') + done), answer(), answer());
  const first = chat();
  await finish(first);
  const id = first.state.session.sessionId ?? '';
  // Room for the system message, a fifth of the window being kept for the reply, plus a small chat.
  const tokens = Math.ceil(1.25 * (REPLY_RULES.length + 60)) + 800;
  const s = new AgentSession('/tmp', (host) => nativeDriver(host, undefined, { ...limits, tokens }, id), id);
  await s.loadHistory();
  s.sendPrompt('second');
  await waitFor(() => expect(s.state.session.running).toBe(false));
  expect(requests[1].messages.map((m) => m.content)).toEqual(['one', 'x'.repeat(256), 'second']);
  s.sendPrompt('/compact retain checks');
  s.sendPrompt('next');
  await waitFor(() => expect(s.state.session.running).toBe(false));
  expect(requests[2].messages.map((m) => m.content)).toEqual(['one\nsecond', 'yes', 'retain checks', 'next']);
  s.sendPrompt('x'.repeat(900));
  expect((await finish(s)).at(-1)?.isError).toBe(true);
  expect(requests).toHaveLength(3);
  expect((await transcripts.search(['needle'], 20)).some((h) => h.sessionId === id)).toBe(true);
});

test('hourly and daily backups restore native history, usage, settings, routing, queue and build state', async () => {
  const usage = { prompt_tokens: 20, completion_tokens: 1, cost: 0 };
  replies.push(
    new Response(`${frame({ content: 'saved' }, 'stop')}data: ${JSON.stringify({ choices: [], usage })}\n\n${done}`),
  );
  const s = chat();
  await finish(s);
  const id = s.state.session.sessionId ?? '';
  const root = mkdtempSync(join(tmpdir(), 'router-backup-'));
  try {
    const state = join(root, '.agentview');
    mkdirSync(join(state, 'openrouter-private/chats'), { recursive: true });
    const journal = `openrouter-private/chats/${id}.json`;
    const settings = 'openrouter-private/settings.json';
    for (const name of [journal, settings]) copyFileSync(join(STATE_DIR, name), join(state, name));
    expect(readFileSync(join(state, journal), 'utf8')).not.toContain(key);
    expect((await transcripts.read(id))?.at(-1)).toMatchObject({ costUsd: 0, tokens: { input: 20 } });
    const files = {
      'chat-providers.json': { [id]: { provider: 'openrouter', runtime: 'openrouter-native' } },
      'restore.json': { chats: [{ sessionId: id, crons: [], queued: [{ id: 'q', text: 'next' }] }] },
      'runs.json': [{ kind: 'build', sessionId: id, state: 'paused' }],
    };
    for (const [name, value] of Object.entries(files)) writeFileSync(join(state, name), JSON.stringify(value));
    const script = join(import.meta.dir, '../../../../assistant/deploy/backup.sh');
    const backup = Bun.spawnSync(['zsh', script, '--local'], {
      env: { ...process.env, HOME: root, STATE_DIR: state, ASSISTANT_DIR: '', TRAVEL_DIR: '' },
      timeout: 30000,
    });
    expect(backup.exitCode).toBe(0);
    for (const folder of ['quarter', '']) {
      const dir = join(state, 'backups', folder);
      const archive = readdirSync(dir).find((n) => n.startsWith('state-')) ?? '';
      const empty = mkdtempSync(join(root, 'restore-'));
      expect(Bun.spawnSync(['tar', '-xzf', join(dir, archive), '-C', empty], { timeout: 10000 }).exitCode).toBe(0);
      for (const name of [journal, settings, ...Object.keys(files)])
        expect(readFileSync(join(empty, name)).equals(readFileSync(join(state, name)))).toBe(true);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('completed tool pairs survive a failed follow-up without repeating the calls', async () => {
  replies.push(batch(), new Response(null, { status: 401 }), answer());
  const first = chat();
  await finish(first);
  const resumed = await reopen(first.state.session.sessionId ?? '');
  resumed.sendPrompt('continue');
  await finish(resumed);
  expect(requests[2].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'tool', 'user']);
  expect(calls).toEqual(['a', 'b']);
});

test('native strategy records an approved edit once before continuing and reopening', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'router-edit-'));
  try {
    const path = join(cwd, 'sample.txt');
    writeFileSync(path, 'old');
    const input = { file_path: 'sample.txt', old_string: 'old', new_string: 'old changed' };
    replies.push(
      new Response(
        frame(
          { tool_calls: [{ index: 0, id: 'edit1', function: { name: 'Edit', arguments: JSON.stringify(input) } }] },
          'tool_calls',
        ) + done,
      ),
      answer(),
    );
    const s = new AgentSession(cwd, nativeStrategy.driver(cwd));
    s.sendPrompt('edit');
    await waitFor(() => expect(s.state.pending).toHaveLength(1));
    const pending = s.state.pending[0];
    expect(pending).toMatchObject({ input, canAlwaysAllow: false });
    expect(readFileSync(path, 'utf8')).toBe('old');
    s.answerPermission(pending.id, true);
    s.answerPermission(pending.id, true);
    await finish(s);
    expect(requests[1].messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'edit1', content: 'Edited\n' });
    const id = s.state.session.sessionId ?? '';
    const restored = new AgentSession(cwd, nativeStrategy.driver(cwd, id), id);
    await restored.loadHistory();
    expect(restored.state.events.filter((e) => e.kind === 'tool_result')).toMatchObject([
      { toolUseId: 'edit1', isError: false },
    ]);
    expect(restored.state.pending).toHaveLength(0);
    restored.close();
    expect(readFileSync(path, 'utf8')).toBe('old changed');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('the chat picker pins billing and never treats a bare ID as consent', async () => {
  await nativeStrategy.verifyLimits('/tmp');
  const s = new AgentSession('/tmp', nativeStrategy.driver('/tmp'));
  s.start();
  expect(s.state.session.model).toBe(selection.id);
  expect(s.state.session.commands.map((c) => c.name)).toContain('build');
  await expect(s.setModel('other/manual')).rejects.toThrow('confirm billing');
  await s.setModel('manual:other/manual');
  replies.push(answer());
  s.sendPrompt('one');
  await finish(s);
  expect(requests[0].model).toBe('other/manual');
  expect(requests[0].tools).toBeUndefined();
  expect(s.state.events).toContainEqual(
    expect.objectContaining({ kind: 'system', text: 'other/manual · Tokens unknown · Cost unknown' }),
  );
});
