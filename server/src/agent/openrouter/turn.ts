import { setTimeout as delay } from 'node:timers/promises';
import type { RouterChoice } from '../../../../shared/workspace/openrouter.js';
import type { AgentHost } from '../types.js';
import { LiveText } from '../liveText.js';
import { completion, requestModel } from './settings.js';
import { type RouterCall, stream, TurnError } from './stream.js';

export type Message = {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: RouterCall[];
  tool_call_id?: string;
};
export type RouterTools = {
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

export async function runTurn(
  host: AgentHost,
  choice: RouterChoice,
  messages: Message[],
  signal: AbortSignal,
  tools?: RouterTools,
  budget = limits,
) {
  const live = new LiveText(host);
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
        ? 'OpenRouter rate limit reached'
        : status === 401 || status === 403
          ? 'OpenRouter authentication failed'
          : 'OpenRouter request failed',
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
      if (usage.completion_tokens > max) throw new TurnError('Token limit reached');
    } else known = false;
    if (usage?.cost == null) priced = false;
    else cost += usage.cost;
    if (free && cost > 0) throw new TurnError('Unexpected OpenRouter charge');
    remaining -= usage ? usage.prompt_tokens + usage.completion_tokens : prompt + max;
    if (remaining < 0) throw new TurnError('Token limit reached');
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
        throw new TurnError('Invalid or repeated tool call');
      repeats.set(key, count);
      ids.add(call.id);
    }
  }
  async function execute(calls: RouterCall[], tools: RouterTools) {
    for (const call of calls) {
      signal.throwIfAborted();
      host.pushEvent({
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
      host.pushEvent({ kind: 'tool_result', id: crypto.randomUUID(), toolUseId: call.id, ...result, at: Date.now() });
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.text });
    }
  }
  async function retry(response: Response) {
    void response.body?.cancel().catch(() => undefined);
    if (response.status !== 429 || retries <= 0) failure(response.status);
    retries--;
    await delay(250 * (budget.retries - retries), undefined, { signal });
    return null;
  }
  async function request(id: string, add: (part: string) => void) {
    signal.throwIfAborted();
    const model = await requestModel(choice, signal);
    signal.throwIfAborted();
    const free = model.billing === 'free';
    if (budget.usd !== null && (!free || budget.usd < 0)) throw new TurnError('Cannot bound OpenRouter cost');
    const schemas = model.tools && tools?.schemas.length ? tools.schemas : undefined;
    const prompt = Buffer.byteLength(JSON.stringify([messages, schemas])) + 32 * messages.length;
    const max = Math.min(4096, Math.min(model.context ?? remaining, remaining) - prompt);
    if (max <= 0) throw new TurnError('Token limit reached');
    const response = await completion(
      JSON.stringify({
        model: model.id,
        messages,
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
      if (bytes < 0) throw new TurnError('Output limit reached');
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
      if (!tools || step + 1 >= budget.steps || !remaining) throw new TurnError('Step limit reached');
      validate(calls, tools);
      messages.push({ role: 'assistant', content: text, tool_calls: calls });
      await execute(calls, tools);
    }
    throw new TurnError('Step limit reached');
  } finally {
    live.end();
  }
}
