import type { AgentRuntime, Provider, BusyWhy, ChatEvent, LiveAgent } from '../../../../shared/protocol.js';
import type { Cron, RunningTask } from '../../agent/types.js';
import { RUN_ID } from '../../agent/transcriptText.js';
import type { Stopped } from '../../session/resume.js';
import type { AgentSession } from '../../session/session.js';

export type PersistedChat = {
  sessionId: string;
  provider?: Provider;
  runtime?: AgentRuntime;
  crons: Cron[];
  queued?: { id: string; text: string }[];
  // Why the queue waited when it was saved; without it, a queue behind a turn a crash cut off.
  held?: { until: number | null } | null;
  stopped?: Stopped;
};

export const runningAgents = (chat: AgentSession) => liveAgents(chat.state.events);

export const liveAgents = (events: ChatEvent[]): LiveAgent[] =>
  events
    .filter((e): e is Extract<ChatEvent, { kind: 'agent' }> => e.kind === 'agent' && e.status === 'running')
    .map((e) => ({
      id: e.toolUseId,
      description: e.description,
      type: e.subagentType,
      ...(e.group && { group: e.group }),
      startedAt: e.startedAt,
    }))
    .sort((a, b) => a.startedAt - b.startedAt);

export const busy = (chat: AgentSession) =>
  chat.state.session.running ||
  chat.state.session.compacting ||
  runningAgents(chat).length > 0 ||
  (chat.driver.runningTasks?.().length ?? 0) > 0;

export function busyWhy(chat: AgentSession, building: boolean): BusyWhy | undefined {
  if (!busy(chat)) return undefined;
  if (chat.state.pending.length > 0) return 'waiting for approval';
  if (chat.state.session.running || chat.state.session.compacting)
    return building ? 'build task running' : 'turn running';
  return 'background agent';
}

export function stoppedOf(events: ChatEvent[], tasks: RunningTask[], midTurn: boolean): Stopped | undefined {
  if (!midTurn && !tasks.length) return undefined;
  return {
    midTurn,
    tasks: tasks.map(({ toolUseId, tool, description }) => {
      if (tool !== 'Workflow') return { description, tool };
      const call = events.find((e) => e.kind === 'tool_use' && e.id === toolUseId);
      const result = events.find((e) => e.kind === 'tool_result' && e.toolUseId === toolUseId);
      const runId = result?.kind === 'tool_result' ? result.text.match(RUN_ID)?.[1] : undefined;
      const scriptPath = call?.kind === 'tool_use' ? call.input.scriptPath : undefined;
      return { description, tool, ...(runId && { runId }), ...(typeof scriptPath === 'string' && { scriptPath }) };
    }),
  };
}

const wellFormed = (s: unknown): s is Stopped => {
  const tasks = (s as { tasks?: unknown } | null | undefined)?.tasks;
  return (
    Array.isArray(tasks) &&
    tasks.every((t) => typeof (t as { description?: unknown } | null | undefined)?.description === 'string')
  );
};

export function parseSaved(raw: string): { view?: string; chats: PersistedChat[] } | null {
  let saved: { view?: unknown; chats?: unknown } | null;
  try {
    saved = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(saved?.chats)) return null;
  const chats = (saved.chats as Record<string, unknown>[])
    .filter((c) => typeof c?.sessionId === 'string')
    .map(({ stopped, ...c }) => ({
      ...c,
      crons: Array.isArray(c.crons) ? c.crons : [],
      ...(wellFormed(stopped) && { stopped }),
    })) as PersistedChat[];
  return { view: typeof saved.view === 'string' ? saved.view : undefined, chats };
}

// The chats written a second after a change, for a crash that skips saveAndExit: every open chat with its scheduled
// jobs and queued messages, as the clean exit saves them. Stopped work stays out: it would be stale by then.
export const crashSaved = (
  chats: {
    sessionId: string | null;
    provider?: Provider;
    runtime?: AgentRuntime;
    crons?: Cron[];
    queued?: { id: string; text: string }[];
    held?: PersistedChat['held'];
  }[],
): PersistedChat[] =>
  chats.flatMap(({ sessionId, provider, runtime, crons, queued, held }) =>
    sessionId
      ? [
          {
            sessionId,
            ...(provider && { provider }),
            ...(runtime && { runtime }),
            crons: crons ?? [],
            ...(queued?.length && { queued }),
            ...(held && { held }),
          },
        ]
      : [],
  );
