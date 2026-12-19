import { describe, expect, it } from 'bun:test';
import { type AskInput, AskLimitError } from '../agent/ask.js';
import type { OneShotResult } from '../agent/claude/oneShot.js';
import { type AskDeps, askHandler } from './handler.js';
import { askLimits } from './limits.js';

const PORT = 7791;
const TOKEN = 'secret';
const ok = (over: Partial<OneShotResult> = {}): OneShotResult => ({
  text: 'answer',
  structured: null,
  error: '',
  messages: [{ id: 'm', model: 'haiku', usage: { input_tokens: 7, output_tokens: 3 } }],
  ...over,
});

function setup(run: (i: AskInput) => Promise<OneShotResult> = async () => ok()) {
  const inputs: AskInput[] = [];
  const lines: string[] = [];
  const deps: AskDeps = {
    run: (i) => {
      inputs.push(i);
      return run(i);
    },
    token: () => TOKEN,
    settings: () => ({ port: PORT, model: 'haiku', perHour: 60 }),
    limits: askLimits(),
    log: (m) => lines.push(m),
  };
  return { inputs, lines, handler: askHandler(deps) };
}

type Opts = { body?: unknown; raw?: string; headers?: Record<string, string>; remote?: string };
function req({ body = { prompt: 'hi', webSearch: false }, raw, headers = {}, remote = '127.0.0.1' }: Opts = {}) {
  const r = new Request(`http://127.0.0.1:${PORT}/api/ask`, {
    method: 'POST',
    headers: { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}`, ...headers },
    body: raw ?? JSON.stringify(body),
  });
  return [r, { remote, port: PORT }] as const;
}

async function send(handler: ReturnType<typeof setup>['handler'], opts?: Opts) {
  const res = await handler(...req(opts));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('ask handler caller checks', () => {
  it('refuses a foreign remote address with 403', async () => {
    const { handler, inputs } = setup();
    const r = await send(handler, { remote: '100.64.0.5' });
    expect(r.status).toBe(403);
    expect(typeof r.body.error).toBe('string');
    expect(inputs).toHaveLength(0);
  });

  it('refuses a foreign Host header with 403', async () => {
    const { handler } = setup();
    const r = await send(handler, { headers: { host: 'evil.example:7791' } });
    expect(r.status).toBe(403);
    expect(typeof r.body.error).toBe('string');
  });

  it('refuses a request with an Origin header with 403', async () => {
    const { handler } = setup();
    const r = await send(handler, { headers: { origin: 'http://127.0.0.1:7791' } });
    expect(r.status).toBe(403);
  });

  it('checks the caller before the token', async () => {
    const { handler } = setup();
    expect((await send(handler, { remote: '10.0.0.2', headers: { authorization: 'Bearer nope' } })).status).toBe(403);
  });

  it('accepts ::1 and a localhost Host', async () => {
    const { handler } = setup();
    expect((await send(handler, { remote: '::1', headers: { host: `localhost:${PORT}` } })).status).toBe(200);
  });
});

describe('ask handler token and body', () => {
  it('refuses a missing or wrong token with 401', async () => {
    const { handler } = setup();
    expect((await send(handler, { headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
    const [r, conn] = req();
    r.headers.delete('authorization');
    expect((await handler(r, conn)).status).toBe(401);
  });

  const bad: [string, Opts, string][] = [
    ['not JSON', { raw: '{nope' }, 'JSON'],
    ['a missing prompt', { body: { webSearch: false } }, 'prompt'],
    ['an empty prompt', { body: { prompt: '', webSearch: false } }, 'prompt'],
    ['a prompt over 200,000 chars', { body: { prompt: 'x'.repeat(200_001), webSearch: false } }, 'prompt'],
    ['a missing webSearch', { body: { prompt: 'hi' } }, 'webSearch'],
    ['a string webSearch', { body: { prompt: 'hi', webSearch: 'yes' } }, 'webSearch'],
    ['a timeoutSec of 0', { body: { prompt: 'hi', webSearch: false, timeoutSec: 0 } }, 'timeoutSec'],
    ['a timeoutSec of 301', { body: { prompt: 'hi', webSearch: false, timeoutSec: 301 } }, 'timeoutSec'],
    ['a schema that is not an object', { body: { prompt: 'hi', webSearch: false, schema: 'x' } }, 'schema'],
    ['an unreadable schema', { body: { prompt: 'hi', webSearch: false, schema: { type: 'banana' } } }, 'schema'],
  ];
  for (const [name, opts, field] of bad) {
    it(`answers 400 naming the field for ${name}`, async () => {
      const { handler, inputs } = setup();
      const r = await send(handler, opts);
      expect(r.status).toBe(400);
      expect(String(r.body.error)).toContain(field);
      expect(inputs).toHaveLength(0);
    });
  }

  it('ignores unknown fields and passes 120 s as the default timeout', async () => {
    let fired = false;
    const { handler, inputs } = setup(async (i) => {
      i.signal?.addEventListener('abort', () => {
        fired = true;
      });
      return ok();
    });
    const r = await send(handler, { body: { prompt: 'hi', webSearch: true, extra: 1 } });
    expect(r.status).toBe(200);
    expect(inputs[0]).toMatchObject({ prompt: 'hi', webSearch: true, model: 'haiku', caller: 'unknown' });
    expect(fired).toBe(false);
  });

  it('names the caller from X-Ask-Caller and logs one line', async () => {
    const { handler, inputs, lines } = setup();
    await send(handler, { headers: { 'x-ask-caller': 'novel-reader' } });
    expect(inputs[0]?.caller).toBe('novel-reader');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^novel-reader 200 \d+ms model=haiku in=7 out=3$/);
    await send(handler, { headers: { 'x-ask-caller': 'Bad Name!' } });
    expect(inputs[1]?.caller).toBe('unknown');
  });
});

describe('ask handler replies', () => {
  const schema = { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] };

  it('answers 200 with text and null json without a schema', async () => {
    const { handler } = setup();
    expect(await send(handler)).toEqual({ status: 200, body: { text: 'answer', json: null } });
  });

  it('answers 200 with the validated json with a schema', async () => {
    const { handler, inputs } = setup(async () => ok({ structured: { n: 4 } }));
    const r = await send(handler, { body: { prompt: 'hi', webSearch: false, schema } });
    expect(r).toEqual({ status: 200, body: { text: 'answer', json: { n: 4 } } });
    expect(inputs[0]?.schema).toEqual(schema);
  });

  it('answers 500 when the output does not match the schema', async () => {
    const { handler } = setup(async () => ok({ structured: { n: 'four' } }));
    expect((await send(handler, { body: { prompt: 'hi', webSearch: false, schema } })).status).toBe(500);
  });

  it('answers 429 when the account is at its limit', async () => {
    const { handler } = setup(async () => {
      throw new AskLimitError('The account is at its usage limit');
    });
    expect(await send(handler)).toEqual({ status: 429, body: { error: 'The account is at its usage limit' } });
  });

  it('answers 429 for a third concurrent ask', async () => {
    const { promise: gate, resolve: finish } = Promise.withResolvers<void>();
    const { handler } = setup(async () => {
      await gate;
      return ok();
    });
    const a = send(handler);
    const b = send(handler);
    const c = await send(handler);
    expect(c).toEqual({ status: 429, body: { error: 'Busy: 2 asks running' } });
    finish();
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
  });

  it('answers 504 on timeout and aborts the runner', async () => {
    let aborted = false;
    const { handler } = setup(
      (i) =>
        new Promise((_, reject) => {
          i.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
        }),
    );
    const r = await send(handler, { body: { prompt: 'hi', webSearch: false, timeoutSec: 1 } });
    expect(r.status).toBe(504);
    expect(aborted).toBe(true);
  });

  it('answers 500 on a runner error or an error result', async () => {
    const thrown = setup(async () => {
      throw new Error('sdk broke');
    });
    expect(await send(thrown.handler)).toEqual({ status: 500, body: { error: 'sdk broke' } });
    const failed = setup(async () => ok({ error: 'error_max_turns' }));
    expect(await send(failed.handler)).toEqual({ status: 500, body: { error: 'error_max_turns' } });
  });
});
