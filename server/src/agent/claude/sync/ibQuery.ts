import os from 'node:os';
import { KEEP_TRANSCRIPTS } from '../../../../../shared/node/transcripts.js';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { stopOnOverage } from '../accounts.js';
import { IB_NOT_CONNECTED } from '../../../../../shared/finance/finance.js';
import { sleep } from '../../../../../shared/util.js';

export const IB_SERVER = 'claude.ai Interactive Brokers (IBKR)';

export type Timing = { total: number; wait: number; poll: number };
export const TIMING: Timing = { total: 120_000, wait: 60_000, poll: 1_000 };
export type IbTools = { model: string; allowed: string[]; disallowed: string[]; maxTurns?: number };
export type IbCall = { name: string; input: unknown; result: string; error?: boolean };

type Block = {
  type: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
};
const resultText = (c: unknown) =>
  Array.isArray(c) ? c.map((x: { text?: string }) => x.text ?? '').join('') : String(c ?? '');

// One read-only query on the main account through the IB connector: waits for the connector, aborts after timing.total,
// and returns the final answer plus every tool call with its result text.
export async function runIbQuery(
  text: string,
  tools: IbTools,
  timing: Timing = TIMING,
): Promise<{ result: string; calls: IbCall[] }> {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), timing.total);
  let ready!: () => void;
  const connected = new Promise<void>((r) => (ready = r));
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    await connected;
    yield { type: 'user', parent_tool_use_id: null, session_id: '', message: { role: 'user', content: text } };
  }
  // biome-ignore lint/style/noProcessEnv: the Claude process inherits the server's environment
  const env: Record<string, string | undefined> = { ...process.env, ENABLE_TOOL_SEARCH: 'false' };
  delete env.CLAUDE_CONFIG_DIR;
  const q = query({
    prompt: prompt(),
    options: {
      model: tools.model,
      cwd: os.homedir(),
      persistSession: false,
      settingSources: [],
      settings: KEEP_TRANSCRIPTS,
      maxTurns: tools.maxTurns ?? 20,
      abortController,
      env,
      allowedTools: tools.allowed,
      disallowedTools: tools.disallowed,
      canUseTool: async (name, input) =>
        tools.allowed.includes(name)
          ? { behavior: 'allow', updatedInput: input }
          : { behavior: 'deny', message: 'The finance sync only reads the IB account' },
    },
  });
  let notConnected = false;
  const waitForIb = async () => {
    for (let t = 0; t < timing.wait && !abortController.signal.aborted; t += timing.poll) {
      const list = await q.mcpServerStatus().catch(() => null);
      if (list?.some((s) => s.name === IB_SERVER && s.status === 'connected')) return ready();
      await sleep(timing.poll);
    }
    notConnected = true;
    abortController.abort();
  };
  const pending = new Map<string, { name: string; input: unknown }>();
  const calls: IbCall[] = [];
  try {
    void waitForIb();
    for await (const m of q) {
      stopOnOverage('main', m);
      const content =
        (m.type === 'assistant' || m.type === 'user') && Array.isArray(m.message.content)
          ? (m.message.content as Block[])
          : [];
      for (const c of content) {
        if (c.type === 'tool_use' && c.id && c.name) pending.set(c.id, { name: c.name, input: c.input });
        const call = c.type === 'tool_result' && c.tool_use_id ? pending.get(c.tool_use_id) : undefined;
        if (call && c.tool_use_id) {
          pending.delete(c.tool_use_id);
          calls.push({ ...call, result: resultText(c.content), ...(c.is_error ? { error: true } : {}) });
        }
      }
      if (m.type === 'result') {
        if (m.subtype === 'success') return { result: m.result, calls };
        throw new Error(`IB sync failed: ${m.subtype}`);
      }
    }
    throw new Error(notConnected ? IB_NOT_CONNECTED : 'IB sync ended without an answer');
  } catch (e) {
    if (notConnected) throw new Error(IB_NOT_CONNECTED);
    if (abortController.signal.aborted) throw new Error('IB sync timed out');
    throw e;
  } finally {
    clearTimeout(timer);
    ready();
  }
}
