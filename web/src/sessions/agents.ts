import type { AgentEvent, AgentStatus, ChatEvent, LiveAgent, TurnMeter } from '../../../shared/protocol';
import { elapsed, tokens, withLive } from '../../../shared/chat/timeline';
import {
  createTranscriptBuilder,
  denied,
  firstLine,
  standIn,
  stepLabel,
  type Item,
  type ToolResult,
  type ToolUse,
} from '../chat/transcript/rows/steps';

export type Agent = {
  id: string;
  use: ToolUse;
  info?: AgentEvent;
  result?: ToolResult;
  steps: Item[];
  description: string;
  type: string;
  group?: string;
  model: string | null;
  prompt: string;
  status: AgentStatus;
  startedAt: number;
  endedAt: number | null;
  lastStep: string;
  lastAt: number;
};

function stepText(it: Item | undefined): string {
  if (!it) return '';
  if (it.kind === 'step' || it.kind === 'agent') {
    const { verb, object } = stepLabel(it.use.name, it.use.input);
    return [verb, object].filter(Boolean).join(' ');
  }
  if (it.kind === 'file') return `Edited ${it.path.split('/').pop()}`;
  if (it.kind === 'assistant' || it.kind === 'system') return firstLine(it.text);
  return '';
}

function agentOf(
  it: Extract<Item, { kind: 'agent' }>,
  info: AgentEvent | undefined,
  lastAt: number,
  live?: LiveAgent,
): Agent {
  const { use, result, steps } = it;
  // The server can end a task (task_updated) before or without a tool result; trust it unless the agent was resumed.
  const running = it.running && !(info && info.status !== 'running' && !result);
  const s = (k: string) => (typeof use.input[k] === 'string' ? (use.input[k] as string) : '');
  const ended: AgentStatus = result?.stopped || denied(result) ? 'stopped' : result?.isError ? 'failed' : 'done';
  const names = withLive(
    {
      startedAt: info?.startedAt ?? use.at,
      description: info?.description || s('description') || 'Sub-agent',
      type: info?.subagentType || s('subagent_type') || 'general-purpose',
    },
    Boolean(info) || !standIn(use),
    live,
  );
  return {
    id: use.id,
    use,
    info,
    result,
    steps,
    description: names.description,
    type: names.type,
    group: info?.group,
    model: info?.model ?? (s('model') || null),
    prompt: info?.prompt || s('prompt'),
    status: running ? 'running' : info && info.status !== 'running' ? info.status : ended,
    startedAt: names.startedAt,
    endedAt: running ? null : (info?.endedAt ?? result?.at ?? null),
    lastStep: stepText(steps[steps.length - 1]),
    lastAt: Math.max(lastAt, use.at),
  };
}

export function reportText(a: Agent): string {
  if (a.result?.text) return a.result.text;
  if (a.status === 'failed' || a.status === 'stopped') return a.info?.progress || `Agent ${a.status}`;
  return '(no report)';
}

const cleanLine = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim().replace(/^[#\-*>\s]+/, ''))
    .find(Boolean) ?? '';

export function agentSummary(it: Extract<Item, { kind: 'agent' }>): string {
  const { result, progress } = it;
  if (it.running) return progress || stepText(it.steps[it.steps.length - 1]) || 'Starting…';
  const stopped = Boolean(result?.stopped) || denied(result);
  if (stopped || result?.isError)
    return firstLine(result?.text ?? '') || progress || (stopped ? 'Agent stopped' : 'Agent failed');
  return cleanLine(result?.text ?? '').slice(0, 200) || 'No report';
}

// The live list names the running agents with their true start, also when their Agent call is not loaded.
export function buildAgents(events: ChatEvent[], build = createTranscriptBuilder(), live: LiveAgent[] = []): Agent[] {
  const info = new Map<string, AgentEvent>();
  const lastAt = new Map<string, number>();
  for (const e of events) {
    if (e.kind === 'agent') info.set(e.toolUseId, e);
    else if ('parent' in e && e.parent) lastAt.set(e.parent, Math.max(lastAt.get(e.parent) ?? 0, e.at));
  }
  const out: Agent[] = [];
  const walk = (items: Item[]) => {
    for (const it of items) {
      if (it.kind !== 'agent') continue;
      out.push(
        agentOf(
          it,
          info.get(it.id),
          lastAt.get(it.id) ?? 0,
          live.find((l) => l.id === it.id),
        ),
      );
      walk(it.steps);
    }
  };
  walk(build(events));
  return out;
}

export function agentCounts(agents: Agent[]) {
  const running = agents.filter((a) => a.status === 'running').length;
  return { running, done: agents.length - running };
}

export { elapsed, tokens };

let cache: { events: ChatEvent[]; live?: LiveAgent[]; agents: Agent[] } | null = null;
const build = createTranscriptBuilder();
export function agentsOf(events: ChatEvent[], live?: LiveAgent[]) {
  if (cache?.events !== events || cache.live !== live)
    cache = { events, live, agents: buildAgents(events, build, live) };
  return cache.agents;
}

// "6s · 280 tokens" beside the working dots; the tokens are left out until the model has streamed some. Android AgentsLogic.kt turnMeter says the same.
export const turnMeter = (turn: TurnMeter | null | undefined, now: number) =>
  turn ? [elapsed(now - turn.startedAt), ...(turn.tokens > 0 ? [tokens(turn.tokens)] : [])].join(' · ') : '';

// Back from an open agent to the list, or undefined while the list shows (the selected agent is gone too).
export const agentBack = (agents: Agent[], selected: string | null, clear: () => void) =>
  selected !== null && agents.some((a) => a.id === selected) ? clear : undefined;

export const openAgent = (id: string | null = null) =>
  window.dispatchEvent(new CustomEvent('open-agent', { detail: id }));
