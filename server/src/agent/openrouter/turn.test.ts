import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { waitFor } from '../../../../testing.js';
import { AgentSession } from '../../session/session.js';
import { nativeDriver } from './driver.js';
import { nativeSettings } from './settings.js';
import { limits, type RouterTools, type Message } from './turn.js';

const key = 'fake-openrouter-sentinel';
const selection = { id: 'sample/chat:free', billing: 'free' };
const data = [{ id: selection.id, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }];
const replies: Response[] = [];
const requests: { model: string; messages: Message[]; tools?: unknown }[] = [];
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
        requests.push(JSON.parse(String(init?.body)));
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
  replies.length = requests.length = calls.length = 0;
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
  expect(await finish(chat({ retries: 1 }))).toMatchObject([{ isError: true }]);
  expect(requests).toHaveLength(6);
  expect(calls).toEqual([]);
});
test('timeout and interrupt cancel the reader or backoff and release queued work', async () => {
  replies.push(new Response(new ReadableStream()));
  expect(await finish(chat({ ms: 30 }))).toMatchObject([{ text: 'OpenRouter turn timed out' }]);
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
  for (const input of [499, 500]) {
    const usage = { prompt_tokens: input, completion_tokens: 1, cost: 0 };
    replies.push(
      new Response(`${frame({ content: 'ok' }, 'stop')}data: ${JSON.stringify({ choices: [], usage })}\n\n${done}`),
    );
  }
  expect(await finish(chat({ tokens: 500 }))).toMatchObject([{ costUsd: 0, tokens: { input: 499, output: 1 } }]);
  expect(await finish(chat({ tokens: 500 }))).toMatchObject([{ isError: true }]);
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
