import { setTimeout as delay } from 'node:timers/promises';
import type { ChatEvent } from '../../../../shared/protocol.js';
import type { RouterChoice } from '../../../../shared/workspace/openrouter.js';
import type { AgentHost } from '../types.js';
import { LiveText } from '../liveText.js';
import { passingFailure } from '../passing.js';
import { REPLY_RULES, STATUS_RULES, WRITING_RULES } from '../tools/status.js';
import { completion, requestModel } from './settings.js';
import { type RouterCall, stream, TurnError } from './stream.js';

export type Message = {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: RouterCall[];
  tool_call_id?: string;
};
type System = { role: 'system'; content: string };
export type RouterTools = {
  prepare?: (signal: AbortSignal) => Promise<void>;
  schemas: { type: 'function'; function: { name: string; parameters: Record<string, unknown> } }[];
  run: (call: RouterCall, signal: AbortSignal) => Promise<{ text: string; isError: boolean }>;
};
export const limits = {
  steps: 12,
  repeats: 2,
  bytes: 128000,
  tokens: 64000,
  retries: 2,
  ms: 300000,
  usd: null as number | null,
};

const OUT_OF_TOKENS = 'The turn used all its tokens. Ask for less at a time.';
const OUT_OF_STEPS = 'The turn used all its steps. Ask it to continue.';

// Sent first with every request and never saved in the journal. A model without tools has no status to report.
const instructions = (tools: boolean): System => ({
  role: 'system',
  content: [...(tools ? [STATUS_RULES] : []), REPLY_RULES, WRITING_RULES].join(' '),
});

export function size(messages: (Message | System)[], schemas?: RouterTools['schemas']) {
  return Buffer.byteLength(JSON.stringify([messages, schemas])) + 32 * messages.length;
}

// Keep every user instruction verbatim. Fold only completed exchanges before the latest prompt.
export function compact(messages: Message[], instructions = '', active = false) {
  const last = active ? messages.map((m) => m.role).lastIndexOf('user') : messages.length;
  if (last > 0) {
    const earlier = messages.slice(0, last);
    const prompts = earlier.filter((m) => m.role === 'user').map((m) => m.content);
    const reply = earlier.reverse().find((m) => m.role === 'assistant' && !m.tool_calls)?.content;
    const checkpoint: Message[] = [{ role: 'user', content: prompts.join('\n') }];
    if (reply) checkpoint.push({ role: 'assistant', content: reply.slice(-256) });
    if (size(checkpoint) < size(earlier)) messages.splice(0, last, ...checkpoint);
  }
  if (instructions) messages.push({ role: 'user', content: instructions });
}

export async function runTurn(
  host: AgentHost,
  choice: RouterChoice,
  messages: Message[],
  signal: AbortSignal,
  tools: RouterTools | undefined,
  budget = limits,
  recordEvent: (event: ChatEvent, completed?: Message[]) => void,
) {
  function pushEvent(event: ChatEvent, completed?: Message[]) {
    recordEvent(event, completed);
    host.pushEvent(event);
  }
  const live = new LiveText({ pushEvent: (e) => pushEvent(e), emit: (m) => host.emit(m) });
  const ids = new Set<string>(),
    repeats = new Map<string, number>();
  let remaining = budget.tokens,
    bytes = budget.bytes,
    retries = budget.retries;
  let input = 0,
    output = 0,
    cost = 0,
    known = true,
    priced = true;

  function failure(status: number) {
    throw new TurnError(
      status === 429
        ? 'OpenRouter is rate limiting. Try again in a minute.'
        : status === 401 || status === 403
          ? 'OpenRouter did not accept the key. Check it in Settings > Models.'
          : status >= 500
            ? 'OpenRouter is not working right now. Try again in a minute.'
            : `OpenRouter refused the request (${status}). Try again or pick another model.`,
      passingFailure(status),
    );
  }

  function record(
    usage: { prompt_tokens: number; completion_tokens: number; cost?: number | null } | null | undefined,
    max: number,
    free: boolean,
    prompt: number,
  ) {
    if (usage) {
      input += usage.prompt_tokens;
      output += usage.completion_tokens;
      if (usage.completion_tokens > max) throw new TurnError(OUT_OF_TOKENS);
    } else known = false;
    if (usage?.cost == null) priced = false;
    else cost += usage.cost;
    if (free && cost > 0) throw new TurnError('Unexpected OpenRouter charge');
    remaining -= usage ? usage.prompt_tokens + usage.completion_tokens : prompt + max;
    if (remaining < 0) throw new TurnError(OUT_OF_TOKENS);
  }
  function validate(calls: RouterCall[], tools: RouterTools) {
    for (const call of calls) {
      const key = JSON.stringify([call.function.name, JSON.parse(call.function.arguments)]);
      const count = (repeats.get(key) ?? 0) + 1;
      if (
        count > budget.repeats ||
        ids.has(call.id) ||
        host.eventById(call.id) ||
        !tools.schemas.some((s) => s.function.name === call.function.name)
      )
        throw new TurnError('The model made a wrong or repeated tool call. Try again or pick another model.');
      repeats.set(key, count);
      ids.add(call.id);
    }
  }
  async function execute(calls: RouterCall[], tools: RouterTools) {
    const assistant = messages.length - 1;
    for (const [index, call] of calls.entries()) {
      signal.throwIfAborted();
      pushEvent({
        kind: 'tool_use',
        id: call.id,
        name: call.function.name,
        input: JSON.parse(call.function.arguments),
        summary: call.function.name,
        at: Date.now(),
      });
      let result: { text: string; isError: boolean };
      try {
        result = await tools.run(call, signal);
      } catch {
        result = { text: 'Tool failed', isError: true };
      }
      if (signal.aborted) result = { text: 'Stopped', isError: true };
      if (Buffer.byteLength(result.text) > 32000) result = { text: 'Tool output limit reached', isError: true };
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.text });
      const completed = messages.slice();
      completed[assistant] = { ...messages[assistant], tool_calls: calls.slice(0, index + 1) };
      pushEvent(
        { kind: 'tool_result', id: crypto.randomUUID(), toolUseId: call.id, ...result, at: Date.now() },
        completed,
      );
    }
  }
  async function retry(response: Response) {
    void response.body?.cancel().catch(() => undefined);
    if (response.status !== 429 || retries <= 0) failure(response.status);
    retries--;
    await delay(250 * (budget.retries - retries), undefined, { signal });
    return null;
  }
  function fit(context: number | null, schemas?: RouterTools['schemas']) {
    const window = Math.min(context ?? remaining, remaining);
    const reserve = Math.min(4096, Math.max(1, Math.floor(window / 5)));
    const system = instructions(Boolean(schemas));
    if (size([system, ...messages], schemas) + reserve > window) compact(messages, '', true);
    const sent = [system, ...messages];
    const prompt = size(sent, schemas);
    if (prompt + reserve > window)
      throw new TurnError('The chat is too long for this model. Shorten the prompt or use /clear.');
    host.setSession({ contextWindow: context, context: prompt });
    const max = Math.min(4096, window - prompt);

    return { sent, prompt, max };
  }
  async function request(id: string, add: (part: string) => void) {
    signal.throwIfAborted();
    const model = await requestModel(choice, signal);
    signal.throwIfAborted();
    const free = model.billing === 'free';
    if (budget.usd !== null && (!free || budget.usd < 0)) throw new TurnError('Cannot bound OpenRouter cost');
    if (model.tools) await tools?.prepare?.(signal);
    signal.throwIfAborted();
    const schemas = model.tools && tools?.schemas.length ? tools.schemas : undefined;
    const { sent, prompt, max } = fit(model.context, schemas);
    const response = await completion(
      JSON.stringify({
        model: model.id,
        messages: sent,
        stream: true,
        max_tokens: max,
        tools: schemas,
        provider: {
          allow_fallbacks: false,
          require_parameters: true,
          ...(free && { max_price: { prompt: 0, completion: 0, request: 0 } }),
        },
      }),
      signal,
    );
    if (!response.ok || !response.body) return retry(response);
    const result = await stream(response.body, signal, Boolean(schemas), (part) => {
      bytes -= Buffer.byteLength(part);
      if (bytes < 0) throw new TurnError('The reply got too long. Ask for a shorter one.');
      add(part);
      live.delta(id, part);
    });
    live.finish(id);
    record(result.usage, max, free, prompt);
    return result.calls;
  }
  try {
    for (let step = 0; step < budget.steps; step++) {
      const id = crypto.randomUUID();
      let text = '';
      let calls: RouterCall[] | null;
      do {
        calls = await request(id, (part) => {
          text += part;
        });
      } while (!calls);
      signal.throwIfAborted();
      if (!calls.length) {
        messages.push({ role: 'assistant', content: text });
        return {
          text,
          costUsd: priced ? cost : null,
          tokens: known ? { model: choice.id, input, output, cacheWrite: 0, cachedInput: 0, reasoning: 0 } : undefined,
        };
      }
      if (!tools || step + 1 >= budget.steps || !remaining) throw new TurnError(OUT_OF_STEPS);
      validate(calls, tools);
      messages.push({ role: 'assistant', content: text, tool_calls: calls });
      await execute(calls, tools);
    }
    throw new TurnError(OUT_OF_STEPS);
  } finally {
    live.end();
  }
}
