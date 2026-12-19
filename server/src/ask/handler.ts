import { z } from 'zod';
import type { AskInput } from '../agent/ask.js';
import { AskLimitError } from '../agent/ask.js';
import type { OneShotResult } from '../agent/claude/oneShot.js';
import { log } from '../log.js';
import type { AskSettings } from '../settings.js';
import type { AskLimits } from './limits.js';
import { bearerMatches } from './token.js';

const Body = z.object({
  prompt: z.string().min(1).max(200_000),
  webSearch: z.boolean(),
  schema: z.record(z.string(), z.unknown()).optional(),
  timeoutSec: z.number().min(1).max(300).default(120),
});

export type AskDeps = {
  run: (input: AskInput) => Promise<OneShotResult>;
  token: () => string | null;
  settings: () => AskSettings;
  limits: AskLimits;
  now?: () => number;
  log?: (message: string) => void;
};

// What the listener knows about the connection: the peer's address and the port it bound.
export type AskConn = { remote: string; port: number };

class AskTimeout extends Error {}

const reply = (status: number, body: object) => Response.json(body, { status });
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Refuses anything that is not a local app: a foreign peer, a Host other than this listener (DNS rebinding) or an
// Origin header (a browser page).
function callerError(req: Request, conn: AskConn): string {
  if (!LOOPBACK.has(conn.remote)) return 'Only this Mac may ask';
  const host = req.headers.get('host');
  if (host !== `127.0.0.1:${conn.port}` && host !== `localhost:${conn.port}`) return 'Wrong Host header';
  if (req.headers.has('origin')) return 'Browser requests are refused';
  return '';
}

function callerName(req: Request): string {
  const c = req.headers.get('x-ask-caller') ?? '';
  return /^[a-z0-9-]{1,40}$/.test(c) ? c : 'unknown';
}

async function readBody(req: Request): Promise<z.infer<typeof Body> | string> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return 'Body is not JSON';
  }
  const parsed = Body.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = issue?.path.join('.') || 'body';
  return `Bad field ${field}: ${issue?.message ?? 'invalid'}`;
}

// Reads an outside caller's JSON schema; null when zod cannot read it, so the ask is refused before any query runs.
function readSchema(schema: Record<string, unknown>): z.ZodType | null {
  try {
    return z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]);
  } catch {
    return null;
  }
}

function runWithTimeout(deps: AskDeps, input: Omit<AskInput, 'signal'>, timeoutSec: number) {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new AskTimeout());
      abort.abort();
    }, timeoutSec * 1000);
  });
  return Promise.race([deps.run({ ...input, signal: abort.signal }), timeout]).finally(() => clearTimeout(timer));
}

type Outcome = { status: number; body: object; result?: OneShotResult; model?: string };

type Accepted = { body: z.infer<typeof Body>; schema: z.ZodType | null };

// Everything before a query: caller, token, body and schema. An Outcome means the ask is refused.
async function accept(req: Request, conn: AskConn, deps: AskDeps): Promise<Accepted | Outcome> {
  const refused = callerError(req, conn);
  if (refused) return { status: 403, body: { error: refused } };
  if (!bearerMatches(req.headers.get('authorization'), deps.token())) {
    return { status: 401, body: { error: 'Missing or wrong token' } };
  }
  const body = await readBody(req);
  if (typeof body === 'string') return { status: 400, body: { error: body } };
  const schema = body.schema ? readSchema(body.schema) : null;
  if (body.schema && !schema) return { status: 400, body: { error: 'Bad field schema: not a readable JSON schema' } };
  return { body, schema };
}

function answer(result: OneShotResult, schema: z.ZodType | null, model: string): Outcome {
  if (result.error) return { status: 500, body: { error: result.error }, result, model };
  if (!schema) return { status: 200, body: { text: result.text, json: null }, result, model };
  const checked = schema.safeParse(result.structured);
  if (!checked.success || typeof checked.data !== 'object' || checked.data === null) {
    return { status: 500, body: { error: 'The output did not match the schema' }, result, model };
  }
  return { status: 200, body: { text: result.text, json: checked.data }, result, model };
}

function failure(err: unknown, timeoutSec: number, model: string): Outcome {
  if (err instanceof AskTimeout) return { status: 504, body: { error: `No answer in ${timeoutSec} s` }, model };
  if (err instanceof AskLimitError) return { status: 429, body: { error: err.message }, model };
  return { status: 500, body: { error: err instanceof Error ? err.message : String(err) }, model };
}

async function handle(req: Request, conn: AskConn, deps: AskDeps, caller: string): Promise<Outcome> {
  const ok = await accept(req, conn, deps);
  if ('status' in ok) return ok;
  const { body, schema } = ok;
  const settings = deps.settings();
  const slot = deps.limits.acquire(settings.perHour, deps.now?.());
  if (!slot.ok) return { status: 429, body: { error: slot.error } };
  const model = settings.model;
  try {
    const input = { prompt: body.prompt, webSearch: body.webSearch, schema: body.schema, model, caller };
    return answer(await runWithTimeout(deps, input, body.timeoutSec), schema, model);
  } catch (err) {
    return failure(err, body.timeoutSec, model);
  } finally {
    slot.release();
  }
}

const tokens = (r: OneShotResult | undefined, key: 'input_tokens' | 'output_tokens') =>
  r?.messages.reduce((n, m) => n + (m.usage?.[key] ?? 0), 0) ?? 0;

// Answers POST /api/ask: caller checks, token, body, limits, then one read-only query; one log line per call.
export function askHandler(deps: AskDeps) {
  const write = deps.log ?? ((m: string) => log('ask', m));
  return async (req: Request, conn: AskConn): Promise<Response> => {
    const started = Date.now();
    const caller = callerName(req);
    const out = await handle(req, conn, deps, caller);
    const r = out.result;
    write(
      `${caller} ${out.status} ${Date.now() - started}ms model=${out.model ?? '-'} in=${tokens(r, 'input_tokens')} out=${tokens(r, 'output_tokens')}`,
    );
    return reply(out.status, out.body);
  };
}
