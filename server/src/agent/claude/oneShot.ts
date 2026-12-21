import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Account } from '../../../../shared/protocol.js';
import type { CallMessage } from '../../usage/calls.js';
import { configDir, stopOnOverage } from './accounts.js';

export type OneShotInput = {
  prompt: string;
  account: Account;
  model: string;
  // Built-in tools the query may use without asking; [] for none.
  tools: string[];
  // A JSON schema for structured output, returned as `structured`.
  schema?: Record<string, unknown>;
  signal?: AbortSignal;
  maxTurns?: number;
};

export type OneShotResult = {
  text: string;
  structured: unknown;
  // The result's error subtype or message; empty when the query succeeded.
  error: string;
  // Each assistant message, for its tokens.
  messages: CallMessage[];
};

export function oneShotOptions(input: OneShotInput, abortController: AbortController) {
  const dir = configDir(input.account);
  return {
    model: input.model,
    persistSession: false,
    settingSources: [],
    mcpServers: {},
    tools: input.tools,
    allowedTools: input.tools,
    permissionMode: 'dontAsk' as const,
    thinking: { type: 'disabled' as const },
    ...(input.maxTurns && { maxTurns: input.maxTurns }),
    ...(input.schema && { outputFormat: { type: 'json_schema' as const, schema: input.schema } }),
    abortController,
    // biome-ignore lint/style/noProcessEnv: the SDK child inherits the server's environment
    env: { ...process.env, ...(dir && { CLAUDE_CONFIG_DIR: dir }) },
  };
}

export async function oneShot(input: OneShotInput): Promise<OneShotResult> {
  const abortController = new AbortController();
  const abort = () => abortController.abort();
  if (input.signal?.aborted) abort();
  input.signal?.addEventListener('abort', abort);
  const messages: CallMessage[] = [];
  try {
    for await (const m of query({ prompt: input.prompt, options: oneShotOptions(input, abortController) })) {
      stopOnOverage(input.account, m);
      if (m.type === 'assistant') messages.push(m.message);
      if (m.type !== 'result') continue;
      // A refused login is a success with is_error set and the refusal as its text.
      if (m.subtype === 'success' && m.is_error)
        return { text: '', structured: null, error: m.result || 'Failed', messages };
      return m.subtype === 'success'
        ? { text: m.result, structured: m.structured_output ?? null, error: '', messages }
        : { text: '', structured: null, error: m.errors?.join('; ') || m.subtype, messages };
    }
    return { text: '', structured: null, error: 'No result', messages };
  } finally {
    input.signal?.removeEventListener('abort', abort);
  }
}
