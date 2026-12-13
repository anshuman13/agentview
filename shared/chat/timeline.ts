import { exploreLabelOf, exploreRunsOf } from '../workspace/explore';
import { plural } from '../util';

// The chat's inline timeline: which of a turn's steps get a row, their dot, and the subagent lines.
// Android chat/transcript/TimelineLogic.kt says the same; shared/fixtures/timeline-rows.json and agent-rows.json check both.

export type StepState = 'running' | 'done' | 'failed' | 'blocked' | 'stopped';

// A step's dot: running until it has a result (stopped when the turn ended without one), amber when denied or blocked, red when it failed.
export function stepState(s: {
  ended: boolean;
  error?: boolean;
  denied?: boolean;
  stopped?: boolean;
  live: boolean;
}): StepState {
  if (!s.ended) return s.live ? 'running' : 'stopped';
  if (s.stopped) return 'stopped';
  if (s.denied) return 'blocked';
  return s.error ? 'failed' : 'done';
}

// Tools whose steps never get a row: ToolSearch lookups, set_status (the Tasks block) and TodoWrite (its own card).
export const isNoise = (name: string) => name === 'ToolSearch' || name === 'TodoWrite' || name.endsWith('__set_status');

export type TimelineInput = { id: string; name: string; state: StepState; agent?: boolean };

export type TimelineRow =
  | { kind: 'step'; ids: string[]; state: StepState }
  | { kind: 'explored'; ids: string[]; state: StepState; label: string }
  | { kind: 'agents'; ids: string[] };

// A turn's rows: noise dropped, runs of 3 or more good reads and searches as one Explored row, next-door agents as one group.
export function timelineRows(input: TimelineInput[]): TimelineRow[] {
  const rows = input.filter((r) => !isNoise(r.name));
  const runs = exploreRunsOf(rows.map((r) => ({ name: r.agent ? null : r.name, ok: r.state === 'done' })));
  const out: TimelineRow[] = [];
  for (let i = 0; i < rows.length; ) {
    const run = runs.find((x) => x.start === i);
    if (run) {
      const part = rows.slice(run.start, run.end);
      out.push({
        kind: 'explored',
        ids: part.map((r) => r.id),
        state: 'done',
        label: `Explored ${exploreLabelOf(part.map((r) => r.name))}`,
      });
      i = run.end;
      continue;
    }
    const r = rows[i];
    const prev = out[out.length - 1];
    if (r.agent && prev?.kind === 'agents') prev.ids.push(r.id);
    else if (r.agent) out.push({ kind: 'agents', ids: [r.id] });
    else out.push({ kind: 'step', ids: [r.id], state: r.state });
    i++;
  }
  return out;
}

// "6s", "1m 30s", "2h 5m".
export function elapsed(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

// "280 tokens", "12.3k tokens", "52k tokens".
export const tokens = (n: number) => (n < 1000 ? `${n} tokens` : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k tokens`);

export type AgentFacts = { type: string; steps: number; tokens: number | null; ms: number };

// "Explore · 8 steps · 52k tokens · 1m 30s": tokens left out until known, a general-purpose agent called Agent.
export const agentMeta = (a: AgentFacts) =>
  [
    a.type && a.type !== 'general-purpose' ? a.type : 'Agent',
    plural(a.steps, 'step'),
    a.tokens !== null && tokens(a.tokens),
    elapsed(a.ms),
  ]
    .filter(Boolean)
    .join(' · ');

// A group of agents started together: how many rows show, the "+N more agents" row, and one combined line for two or more.
export function agentGroup(list: AgentFacts[], max = 3) {
  const shown = Math.min(list.length, max);
  const rest = list.length - shown;
  const known = list.filter((a) => a.tokens !== null);
  const combined =
    list.length < 2
      ? ''
      : [
          known.length > 0 && tokens(known.reduce((n, a) => n + (a.tokens ?? 0), 0)),
          plural(
            list.reduce((n, a) => n + a.steps, 0),
            'tool',
          ),
          `${elapsed(list.reduce((n, a) => n + a.ms, 0))} combined`,
        ]
          .filter(Boolean)
          .join(' · ');
  return { shown, more: rest > 0 ? `+${plural(rest, 'more agent')}` : '', combined };
}

export type AgentNames = { startedAt: number; description: string; type: string };

// A running agent as the server's live list knows it: the earlier start wins, and an agent whose start event is not loaded (a stand-in) takes the live name and type.
export function withLive(own: AgentNames, known: boolean, live?: AgentNames): AgentNames {
  if (!live) return own;
  return {
    startedAt: Math.min(own.startedAt, live.startedAt),
    description: known ? own.description : live.description || own.description,
    type: known ? own.type : live.type || own.type,
  };
}
