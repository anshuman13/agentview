import type { BackgroundShell, ChatEvent, WorkPage, WorkRow } from '../../../shared/protocol.js';
import { leftRunning } from '../agent/steps.js';

// The agents and commands of a chat as rows of All work, from its events.

type Use = Extract<ChatEvent, { kind: 'tool_use' }>;
type Result = Extract<ChatEvent, { kind: 'tool_result' }>;
type Agent = Extract<ChatEvent, { kind: 'agent' }>;

// gone: the events are from the transcript only, so nothing of them runs.
export type Now = { running: boolean; shells: BackgroundShell[]; canStop: boolean; gone?: true };

const REFUSED =
  /^(?:The user doesn't want to proceed|User denied this action|The user declined|aborted\b|Session closed|The user sent a new message instead|\w+ exited before this was answered)/;

const text = (v: unknown) => (typeof v === 'string' ? v : '');

const ended = (r: Result): WorkRow['state'] => {
  if (r.stopped || REFUSED.test(r.text)) return 'stopped';
  return r.isError ? 'failed' : 'done';
};

function shellEnd(s: BackgroundShell): Pick<WorkRow, 'state' | 'endedAt'> {
  if (s.endedAt === undefined) return { state: 'running' };
  return { state: s.stopped ? 'stopped' : s.failed ? 'failed' : 'done', endedAt: s.endedAt };
}

// A command without an end was cut off with its turn, or with the agent that ran it.
function commandEnd(use: Use, results: Result[], now: Now): Pick<WorkRow, 'state' | 'endedAt' | 'stop'> {
  const shell = now.shells.find((s) => s.toolUseId === use.id);
  if (shell) return { ...shellEnd(shell), ...(shell.endedAt === undefined && now.canStop && { stop: true }) };
  const last = results.at(-1);
  if (!last) return now.running ? { state: 'running' } : { state: 'stopped' };
  if (leftRunning(last.text)) return { state: 'stopped' };
  return { state: ended(last), endedAt: last.at };
}

const commandRow = (use: Use, results: Result[], now: Now): WorkRow => ({
  id: use.id,
  kind: 'command',
  title: text(use.input.description) || text(use.input.command).trim().split('\n')[0] || 'Command',
  startedAt: use.at,
  ...commandEnd(use, results, now),
});

const agentRow = (a: Agent, now: Now): WorkRow => ({
  id: a.toolUseId,
  kind: 'agent',
  title: a.description || 'Sub-agent',
  state: now.gone && a.status === 'running' ? 'stopped' : a.status,
  startedAt: a.startedAt,
  ...(a.endedAt !== null && { endedAt: a.endedAt }),
  ...(a.status === 'running' && now.canStop && !a.group && { stop: true }),
});

function resultsOf(events: ChatEvent[]) {
  const out = new Map<string, Result[]>();
  for (const e of events) if (e.kind === 'tool_result') out.set(e.toolUseId, [...(out.get(e.toolUseId) ?? []), e]);
  return out;
}

// The commands the chat itself ran. Those of an agent are on the agent's page.
const isCommand = (e: ChatEvent): e is Use => e.kind === 'tool_use' && e.name === 'Bash' && e.parent === undefined;

export function workRows(events: ChatEvent[], now: Now): WorkRow[] {
  const results = resultsOf(events);
  return events.flatMap((e) => {
    if (e.kind === 'agent') return [agentRow(e, now)];
    return isCommand(e) ? [commandRow(e, results.get(e.id) ?? [], now)] : [];
  });
}

// The steps of an agent, with those of the agents it started.
export function stepsOf(events: ChatEvent[], agent: string): ChatEvent[] {
  const mine = new Set([agent]);
  return events.filter((e) => {
    if (!('parent' in e) || !e.parent || !mine.has(e.parent)) return false;
    if (e.kind === 'tool_use') mine.add(e.id);
    return true;
  });
}

// file: where a command that was left running writes its output, when that shows more than its result.
export type StepPage = WorkPage & { file?: string };

export function stepPage(events: ChatEvent[], id: string, now: Now): StepPage | null {
  const results = events.filter((e): e is Result => e.kind === 'tool_result' && e.toolUseId === id);
  const last = results.at(-1);
  const agent = events.find((e): e is Agent => e.kind === 'agent' && e.toolUseId === id);
  if (agent)
    return {
      row: agentRow(agent, now),
      prompt: agent.prompt,
      ...(last && { report: last.text }),
      events: stepsOf(events, id),
    };
  const use = events.find((e): e is Use => e.id === id && isCommand(e));
  if (!use) return null;
  const row = commandRow(use, results, now);
  const command = text(use.input.command);
  const file = results.map((r) => leftRunning(r.text)?.file).find(Boolean);
  if (!file) return { row, command, text: last?.text ?? '', ...(last?.cut && { cut: true }) };
  const output = now.shells.find((s) => s.toolUseId === id)?.output;
  return { row, command, text: output ?? '', file };
}
