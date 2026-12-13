import {
  stepState,
  withLive,
  type AgentFacts,
  type StepState,
  type TimelineInput,
} from '../../../../../shared/chat/timeline';
import type { AgentEvent, LiveAgent } from '../../../../../shared/protocol';
import { denied, standIn, type Item } from '../rows/steps';

export type ToolItem = Extract<Item, { kind: 'step' | 'file' | 'agent' }>;

const isTool = (it: Item): it is ToolItem => it.kind === 'step' || it.kind === 'file' || it.kind === 'agent';

// A tool item's dot; live says whether its turn is still running. Android Timeline.kt itemState says the same.
export function itemState(it: ToolItem, live: boolean): StepState {
  if (it.kind === 'file') return stepState({ ended: !it.pending, error: Boolean(it.error), denied: it.denied, live });
  if (it.kind === 'agent' && it.running) return 'running';
  const r = it.result;
  return stepState({ ended: Boolean(r), error: r?.isError, denied: denied(r), stopped: r?.stopped, live });
}

// A fold's tool items as the shared timeline rules take them, with each item by id for drawing the rows.
export function timelineItems(hidden: Item[], live: boolean) {
  const tools = hidden.filter(isTool);
  const byId = new Map(tools.map((it) => [it.id, it]));
  const input: TimelineInput[] = tools.map((it) => ({
    id: it.id,
    name: it.kind === 'file' ? (it.uses[0]?.name ?? 'Edit') : it.use.name,
    state: itemState(it, live),
    ...(it.kind === 'agent' && { agent: true }),
  }));
  return { input, byId };
}

type AgentItem = Extract<Item, { kind: 'agent' }>;

// What an inline agent row shows: name, type, tool steps, tokens and time, with the live list's start for an agent whose
// call is not loaded. Android Timeline.kt agentRow says the same.
export function agentRow(it: AgentItem, info: AgentEvent | undefined, live: LiveAgent | undefined, now: number) {
  const input = it.use.input;
  const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const names = withLive(
    {
      startedAt: info?.startedAt ?? it.use.at,
      description: info?.description || str('description') || 'Sub-agent',
      type: info?.subagentType || str('subagent_type') || 'general-purpose',
    },
    Boolean(info) || !standIn(it.use),
    live,
  );
  const end = it.running ? now : (info?.endedAt ?? it.result?.at ?? now);
  const facts: AgentFacts = {
    type: names.type,
    steps: it.steps.filter(isTool).length,
    tokens: info?.usage?.tokens ?? null,
    ms: Math.max(0, end - names.startedAt),
  };
  return { description: names.description, facts };
}
