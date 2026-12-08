import { MCP_BAD, type ChatEvent, type LiveChat, type PendingRequest } from '../../../shared/protocol.js';
import { chatTitle } from '../../../shared/util.js';
import { replyLine } from '../../../shared/workspace/edits.js';
import { latestTodos, todoCount } from '../../../shared/tasks/todos.js';
import { prChecks, repoKey } from '../integrations/github.js';
import type { OpenTool } from '../integrations/notify.js';
import type { AgentSession } from '../session/session.js';
import { costsOf, modelField } from './summaryCache.js';
import { liveAgents } from './restore.js';
import { editsOf, runField } from './liveFields.js';

export const lastActive = (chat: AgentSession) => chat.state.events.at(-1)?.at ?? chat.created;

type Of<K extends ChatEvent['kind']> = Extract<ChatEvent, { kind: K }>;
type Scan = {
  events: ChatEvent[];
  length: number;
  status?: Of<'status'>;
  firstUser?: Of<'user'>;
  agents: Of<'agent'>[];
  open: Map<string, OpenTool>;
};
const scans = new WeakMap<AgentSession, Scan>();

// Folds one event into the scan; titled says whether a user event there may give the chat its title.
function scanEvent(s: Scan, e: ChatEvent, titled: boolean) {
  if (e.kind === 'status') s.status = e;
  else if (e.kind === 'user' && titled) s.firstUser ??= e;
  else if (e.kind === 'agent') s.agents.push(e);
  else if (e.kind === 'tool_use') s.open.set(e.id, { name: e.name, since: e.at });
  else if (e.kind === 'tool_result') s.open.delete(e.toolUseId);
  else if (e.kind === 'result') s.open.clear();
}

// Events are appended in place; a trim, removal or reload swaps the array, which starts the scan over.
function scanOf(chat: AgentSession) {
  const { events } = chat.state;
  let s = scans.get(chat);
  if (!s || s.events !== events || s.length > events.length) {
    s = { events, length: 0, agents: [], open: new Map() };
    scans.set(chat, s);
  }
  for (let i = s.length; i < events.length; i++) scanEvent(s, events[i], i >= chat.titleFrom);
  s.length = events.length;
  return s;
}

// The newest tool call of a running turn that has not returned, for the stall push. Server only.
export function openTool(chat: AgentSession): OpenTool | undefined {
  if (!chat.state.session.running) return undefined;
  return [...scanOf(chat).open.values()].at(-1);
}

function nowField(e: Of<'status'> | undefined) {
  return e ? { now: { text: e.text, at: e.at, ...(e.done && { done: e.done }), ...(e.next && { next: e.next }) } } : {};
}

// What the first pending request asks, for the Needs you row.
export function askLabel(r: PendingRequest | undefined) {
  if (!r) return undefined;
  if (r.kind === 'question') return 'Question';
  return r.toolName === 'ExitPlanMode' ? 'Plan approval' : `Permission: ${r.toolName.split('__').pop()}`;
}

const CUT = 4000;
const cut = (v: unknown): unknown =>
  typeof v === 'string' && v.length > CUT
    ? `${v.slice(0, CUT)}\n…`
    : Array.isArray(v)
      ? v.map(cut)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x)]))
        : v;

// The first pending request for the list's answer card, with long inputs cut so the live list stays small.
export function firstRequest(r: PendingRequest | undefined): PendingRequest | undefined {
  if (!r || r.kind === 'question') return r;
  return { ...r, input: cut(r.input) as Record<string, unknown> };
}

type SummaryInputs = { stalled: boolean; run: Parameters<typeof runField>[0]; refresh: () => void };

function prChecksField(cwd: string, pr: number, refresh: () => void) {
  const checks = prChecks(cwd, pr, refresh);
  return checks && checks !== 'none' ? { prChecks: checks } : {};
}

export function summary(chat: AgentSession, { stalled, run, refresh }: SummaryInputs): LiveChat {
  const s = chat.state;
  const todos = latestTodos(s.events);
  const progress = todos && todoCount(todos);
  const scan = scanOf(chat);
  const agentList = liveAgents(scan.agents);
  const firstPrompt = scan.firstUser;
  const { cost, spend } = costsOf(s.events, new Date().setHours(0, 0, 0, 0));
  return {
    id: chat.id,
    sessionId: s.session.sessionId,
    ...(chat.firstSession && chat.firstSession !== s.session.sessionId && { firstSession: chat.firstSession }),
    ...(chat.spawnedBy && { spawnedBy: chat.spawnedBy }),
    cwd: chat.cwd,
    ...(s.session.workDir && { workDir: s.session.workDir }),
    title: chat.title || (firstPrompt ? chatTitle(firstPrompt.text) : 'New chat'),
    running: s.session.running,
    agents: agentList.length,
    ...(agentList.length > 0 && { agentList }),
    ...nowField(scan.status),
    pending: s.pending.length,
    ...(s.pending.length > 0 && { ask: askLabel(s.pending[0]), request: firstRequest(s.pending[0]) }),
    status: s.status,
    lastActive: lastActive(chat),
    mcpFailed: s.session.mcp.filter((m) => MCP_BAD.includes(m.status)).length,
    cost,
    ...(Object.keys(spend.week).length > 0 && { spend }),
    stalled,
    ...(chat.failed && { failed: true }),
    ...modelField(s.session.model),
    ...(s.session.provider && { provider: s.session.provider }),
    last: replyLine(s.events),
    edits: editsOf(chat),
    ...(s.session.pr && {
      pr: s.session.pr,
      prRepo: repoKey(chat.cwd),
      ...prChecksField(chat.cwd, s.session.pr, refresh),
    }),
    ...(progress && progress.done < progress.total && { todos: progress }),
    ...runField(run),
  };
}
