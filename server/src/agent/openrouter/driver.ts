import type { AgentDriver, AgentHost, TurnResult } from '../types.js';
import { turnChoice } from './settings.js';
import { TurnError } from './stream.js';
import { limits, type Message, runTurn, type RouterTools } from './turn.js';

async function unsupported(): Promise<never> {
  throw new Error('Unsupported in native OpenRouter');
}

export function nativeDriver(host: AgentHost, tools?: RouterTools, budget = limits): AgentDriver {
  const history: Message[] = [];
  let active: AbortController | undefined;
  let closed = false;
  async function send(text: string) {
    const controller = new AbortController();
    active = controller;
    const timer = setTimeout(() => controller.abort('timeout'), budget.ms);
    const id = crypto.randomUUID();
    let result: TurnResult;
    try {
      const choice = turnChoice();
      host.setSession({ model: choice.id });
      const messages: Message[] = [...history, { role: 'user', content: text }];
      const reply = await runTurn(host, choice, messages, controller.signal, tools, budget);
      controller.signal.throwIfAborted();
      history.push(...messages.slice(history.length));
      result = { id, ok: true, isError: false, ...reply };
    } catch (error) {
      const timeout = controller.signal.reason === 'timeout';
      const interrupted = controller.signal.aborted && !timeout;
      result = {
        id,
        ok: false,
        isError: true,
        interrupted,
        text: timeout ? 'OpenRouter turn timed out' : interrupted ? 'Stopped' : failureText(error),
      };
    } finally {
      clearTimeout(timer);
      active = undefined;
    }
    host.turnResult(result);
  }
  return {
    provider: 'openrouter',
    account: 'main',
    unattended: false,
    instructionFiles: [],
    capabilities: {
      steering: false,
      attachments: false,
      builds: false,
      rewind: false,
      mcp: false,
      mcpEdit: false,
      connectors: false,
      effort: false,
      stopTask: false,
      subagents: false,
      forkAt: false,
      contextUsage: false,
      addDir: false,
    },
    get attached() {
      return !closed;
    },
    accounts: () => [],
    setAccount() {
      throw new Error('Unsupported account');
    },
    limitHit: () => null,
    start: () => undefined,
    send(text) {
      if (active || closed) throw new Error('OpenRouter unavailable');
      void send(text);
    },
    dropInput: () => 0,
    compactEndsTurn: false,
    compact: () => host.compactFailed('Compaction unavailable'),
    command: () => false,
    review: () => host.turnResult({ id: crypto.randomUUID(), ok: false, isError: true, text: 'Review unavailable' }),
    async interrupt() {
      active?.abort();
    },
    setModel: unsupported,
    setEffort: unsupported,
    setPermissionMode: unsupported,
    allow: async () => false,
    rewind: unsupported,
    forkAt: unsupported,
    stopTask: async () => false,
    mcpStatus: async () => null,
    reconnectMcp: unsupported,
    toggleMcp: unsupported,
    addMcp: unsupported,
    loginMcp: unsupported,
    loadHistory: async () => null,
    watchHistory: () => undefined,
    settled: () => undefined,
    kill() {
      active?.abort();
    },
    close() {
      closed = true;
      active?.abort();
    },
  };
}
function failureText(error: unknown) {
  return error instanceof TurnError ? error.message : 'OpenRouter request failed';
}
