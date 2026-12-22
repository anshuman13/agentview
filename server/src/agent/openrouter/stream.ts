import { passingFailure } from '../passing.js';
import { z } from 'zod';

const fragment = z.object({
  index: z.number().int().min(0).max(15),
  id: z.string().min(1).max(256).optional(),
  type: z.literal('function').optional(),
  function: z.object({ name: z.string().optional(), arguments: z.string().optional() }).optional(),
});
const chunk = z.object({
  error: z.never().optional(),
  choices: z
    .array(
      z.object({
        index: z.literal(0).optional(),
        finish_reason: z.enum(['stop', 'tool_calls']).nullish(),
        delta: z.object({
          content: z.string().nullish(),
          tool_calls: z.array(fragment).nullish(),
          function_call: z.never().optional(),
          error: z.never().optional(),
        }),
      }),
    )
    .max(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
      cost: z.number().nonnegative().nullish(),
    })
    .nullish(),
});
export type RouterCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
const CUT_OFF = 'The answer from OpenRouter was cut off. Try again.';

export class TurnError extends Error {
  constructor(
    message: string,
    readonly passing?: string,
  ) {
    super(message);
  }
}

async function* frames(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '',
    size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 4_000_000) throw new TurnError('Stream limit reached');
      pending += decoder.decode(value, { stream: true });
      while (true) {
        const end = /\r?\n\r?\n/.exec(pending);
        if (!end) break;
        const lines = pending.slice(0, end.index).split(/\r?\n/);
        pending = pending.slice(end.index + end[0].length);
        const data = lines.filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart());
        if (data.length) yield data.join('\n');
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}

export async function stream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  tools: boolean,
  delta: (text: string) => void,
) {
  const calls: RouterCall[] = [];
  let finish: string | null | undefined;
  let usage: z.infer<typeof chunk>['usage'];
  for await (const data of frames(body, signal)) {
    signal.throwIfAborted();
    if (data === '[DONE]') {
      validate(calls, finish);
      return { calls, usage };
    }
    const frame = chunk.parse(JSON.parse(data));
    if (frame.usage) {
      if (usage) throw new TurnError('Duplicate usage');
      usage = frame.usage;
    }
    const choice = frame.choices[0];
    if (!choice) continue;
    if (finish) throw new TurnError('Unexpected stream data');
    if (choice.delta.content) delta(choice.delta.content);
    append(calls, choice.delta.tool_calls, tools);
    finish = choice.finish_reason;
  }
  throw new TurnError(CUT_OFF, passingFailure(null));
}

function validate(calls: RouterCall[], finish?: string | null) {
  if (!finish || (finish === 'tool_calls') !== Boolean(calls.length)) throw new TurnError(CUT_OFF);
  const ids = new Set<string>();
  for (const call of calls) {
    if (!call?.id || ids.has(call.id) || !/^[-\w]{1,128}$/.test(call.function.name))
      throw new TurnError('Invalid tool call');
    ids.add(call.id);
    z.record(z.string(), z.unknown()).parse(JSON.parse(call.function.arguments));
  }
}
function append(calls: RouterCall[], parts: z.infer<typeof fragment>[] | null | undefined, tools: boolean) {
  for (const part of parts ?? []) {
    if (!tools) throw new TurnError('Unexpected tool call');
    calls[part.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
    const call = calls[part.index];
    if (part.id && call.id) throw new TurnError('Duplicate tool call');
    call.id ||= part.id ?? '';
    call.function.name += part.function?.name ?? '';
    call.function.arguments += part.function?.arguments ?? '';
  }
}
