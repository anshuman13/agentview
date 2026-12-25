import { openJournal, save } from './journal.js';
import type { AgentDriver, AgentHost, TurnResult } from '../types.js';
import { explicitChoice, requestModel, turnChoice } from './settings.js';
import { passingFailure } from '../passing.js';
import { TurnError } from './stream.js';
import { compact, size, limits, type Message, runTurn, type RouterTools } from './turn.js';

async function unsupported(): Promise<never> {
  throw new Error('Unsupported in native OpenRouter');
}

export function nativeDriver(
  host: AgentHost,
  tools?: RouterTools,
  budget = limits,
  resume?: string,
  fork = false,
): AgentDriver {
  let chat = openJournal(host.cwd, resume, fork);
  // A task's agent is told itself to look at what a cut-off tool left.
  if (host.task) delete chat.review;
  function start() {
    if (!chat.choice && !resume) {
      chat.choice = turnChoice();
      save(chat);
      host.setSession({ model: chat.choice.id });
    }
    if (host.state.session.sessionId !== chat.info.sessionId) host.setSession({ sessionId: chat.info.sessionId });
  }
  let active: AbortController | undefined;
  let closed = false;
  function begin(id: string, text: string, userId?: string) {
    if (chat.review) throw new TurnError('Review the unknown tool outcome and use /clear before continuing.');
    const user = userId && host.eventById(userId);
    chat.events.push(user || { kind: 'user', id: userId ?? crypto.randomUUID(), text, at: Date.now() });
    chat.info.firstPrompt ??= user && user.kind === 'user' ? user.text : text;
    chat.info.title ||= chat.info.firstPrompt.slice(0, 80);
    // A turn that fails before its first tool result would otherwise lose the task's brief.
    if (host.task) chat.messages = [...chat.messages, { role: 'user', content: text }];
    chat.pending = id;
    save(chat);
    chat.choice ??= turnChoice();
    save(chat);
    return chat.choice;
  }
  async function send(text: string, userId?: string) {
    const controller = new AbortController();
    active = controller;
    const timer = setTimeout(() => controller.abort('timeout'), budget.ms);
    const id = crypto.randomUUID();
    let result: TurnResult;
    try {
      const choice = begin(id, text, userId);
      host.setSession({ model: choice.id });
      const messages: Message[] = host.task ? [...chat.messages] : [...chat.messages, { role: 'user', content: text }];
      const reply = await runTurn(host, choice, messages, controller.signal, tools, budget, (event, completed) => {
        if (completed) chat.messages = completed;
        chat.events.push(event);
        if (event.kind === 'tool_use' || event.kind === 'tool_result') save(chat);
      });
      controller.signal.throwIfAborted();
      chat.messages = messages;
      result = { id, ok: true, isError: false, ...reply };
    } catch (error) {
      const timeout = controller.signal.reason === 'timeout';
      const interrupted = controller.signal.aborted && !timeout;
      result = {
        id,
        ok: false,
        isError: true,
        interrupted,
        text: timeout ? 'OpenRouter took too long to answer. Try again.' : interrupted ? 'Stopped' : failureText(error),
        ...(!controller.signal.aborted && { passing: passingOf(error) }),
      };
    } finally {
      clearTimeout(timer);
      active = undefined;
    }
    finish(result);
  }
  function finish(result: TurnResult) {
    const { id } = result;
    if (chat.pending === id) {
      delete chat.pending;
      result.at = Date.now();
      chat.events.push({
        kind: 'result',
        id,
        text: result.interrupted ? '' : result.text,
        isError: !result.interrupted && result.isError,
        at: result.at,
        tokens: result.tokens,
        costUsd: result.costUsd,
        model: chat.choice?.id,
      });
      try {
        save(chat);
      } catch {
        chat.review = true;
        result = { id, ok: false, isError: true, text: 'Could not save OpenRouter history. Review before continuing.' };
      }
    }
    if (result.ok) {
      host.system(usageLine(chat.choice?.id, result));
    }
    host.turnResult(result);
  }
  async function buildBlocked() {
    if (!tools) return 'Builds need workspace tools';
    try {
      const model = await requestModel(chat.choice ?? turnChoice(), AbortSignal.timeout(20000));
      return model.tools ? null : `${model.id} has no tool support, so it cannot build`;
    } catch (error) {
      const text = error instanceof Error ? error.message : '';
      return /^(Select an OpenRouter|OpenRouter (key|catalog)|Model unavailable)/.test(text)
        ? text
        : 'OpenRouter model unavailable';
    }
  }
  return {
    provider: 'openrouter',
    account: 'main',
    unattended: false,
    instructionFiles: [],
    capabilities: {
      steering: false,
      attachments: false,
      builds: Boolean(tools),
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
    start,
    send(text, userId) {
      if (active || closed) throw new Error('OpenRouter unavailable');
      void send(text, userId);
    },
    dropInput: () => 0,
    buildBlocked,
    compactEndsTurn: true,
    compact(instructions) {
      try {
        const before = size(chat.messages);
        compact(chat.messages, instructions);
        save(chat);
        const after = size(chat.messages);
        if (after >= before && !instructions) host.compactFailed('No older context to shorten');
        else host.compacted(before, after);
      } catch {
        host.compactFailed('Cannot save checkpoint');
      }
      host.turnEnded();
    },
    clear() {
      const choice = chat.choice;
      chat = openJournal(host.cwd);
      chat.choice = choice;
      save(chat);
      start();
      host.setSession({ context: 0 });
      host.turnResult({ id: crypto.randomUUID(), ok: true, isError: false, text: '' });
    },
    command: () => false,
    review: () => host.turnResult({ id: crypto.randomUUID(), ok: false, isError: true, text: 'Review unavailable' }),
    async interrupt() {
      active?.abort();
    },
    async setModel(value) {
      if (active || chat.pending || chat.review) throw new Error('Finish or review the current turn first');
      const selected = explicitChoice(value);
      save({ ...chat, choice: selected });
      chat.choice = selected;
      return { model: selected.id };
    },
    setEffort: unsupported,
    // The tools read it from the session.
    setPermissionMode: async () => undefined,
    allow: async () => false,
    rewind: unsupported,
    pointBefore: unsupported,
    goTo: () => undefined,
    forkAt: unsupported,
    stopTask: async () => false,
    mcpStatus: async () => null,
    reconnectMcp: unsupported,
    toggleMcp: unsupported,
    addMcp: unsupported,
    loginMcp: unsupported,
    async loadHistory() {
      if (!resume) return null;
      host.setSession({ model: chat.choice?.id ?? null });
      return { events: [...chat.events], context: size(chat.messages), cache: null };
    },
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
// A request that never reached OpenRouter fails with the network's error code.
function passingOf(error: unknown) {
  if (error instanceof TurnError) return error.passing;
  return error instanceof Error && 'code' in error ? passingFailure(null) : undefined;
}

function failureText(error: unknown) {
  if (error instanceof TurnError) return error.message;
  if (error instanceof Error && 'code' in error) return 'OpenRouter could not be reached. Try again.';
  return 'OpenRouter sent an answer that could not be read. Try again.';
}

function usageLine(model: string | undefined, result: TurnResult) {
  const usage = result.tokens ? `${result.tokens.input} in · ${result.tokens.output} out` : 'Tokens unknown';
  const price = result.costUsd == null ? 'Cost unknown' : `$${result.costUsd}`;
  return `${model} · ${usage} · ${price}`;
}
