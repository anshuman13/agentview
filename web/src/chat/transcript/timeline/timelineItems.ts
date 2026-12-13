import { stepState, type StepState, type TimelineInput } from '../../../../../shared/chat/timeline';
import { denied, type Item } from '../rows/steps';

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
