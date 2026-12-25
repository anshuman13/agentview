import { MCP_BAD, type ChatEvent, type ChatRun, type LiveChat, type PendingRequest } from '../../../shared/protocol.js';
import { waitedFor } from '../../../shared/chat/commands.js';
import { chatTitle } from '../../../shared/util.js';
import { replyLine } from '../../../shared/workspace/edits.js';
import { latestTodos, todoCount } from '../../../shared/tasks/todos.js';
import { prChecks, repoKey } from '../integrations/github.js';
import type { OpenTool } from '../integrations/notify.js';
import type { AgentSession } from '../session/session.js';
import { costsOf, modelField } from './summaryCache.js';
import { isQuiet } from './night/night.js';
import { liveAgents } from './restore/restore.js';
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

function scanEvent(s: Scan, e: ChatEvent, titled: boolean) {
  if (e.kind === 'status') s.status = e;
  else if (e.kind === 'user' && titled) s.firstUser ??= e;
  else if (e.kind === 'agent') s.agents.push(e);
  else if (e.kind === 'tool_use') s.open.set(e.id, { name: e.name, since: e.at });
  else if (e.kind === 'tool_result') s.open.delete(e.toolUseId);
  else if (e.kind === 'result') s.open.clear();
}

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

export function openTool(chat: AgentSession): OpenTool | undefined {
  if (!chat.state.session.running) return undefined;
  return [...scanOf(chat).open.values()].at(-1);
}

function nowField(e: Of<'status'> | undefined) {
  return e ? { now: { text: e.text, at: e.at, ...(e.done && { done: e.done }), ...(e.next && { next: e.next }) } } : {};
}

export function askLabel(r: PendingRequest | undefined) {
  if (!r) return undefined;
  if (r.kind === 'question') return 'Question';
  return r.toolName === 'ExitPlanMode' ? 'Plan approval' : r.title;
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

export function firstRequest(r: PendingRequest | undefined): PendingRequest | undefined {
  if (!r || r.kind === 'question') return r;
  return { ...r, input: cut(r.input) as Record<string, unknown> };
}

type SummaryInputs = {
  stalled: boolean;
  unseen: boolean;
  quietTurns?: boolean;
  run: Parameters<typeof runField>[0];
  refresh: () => void;
};

function prChecksField(cwd: string, pr: number, refresh: () => void) {
  const checks = prChecks(cwd, pr, refresh);
  return checks && checks !== 'none' ? { prChecks: checks } : {};
}

function asksField(
  { state: { pending, session }, plans, approvals }: AgentSession,
  run?: ChatRun,
): Pick<LiveChat, 'pending' | 'later' | 'quiet' | 'ask' | 'request'> {
  const open = pending.filter((r) => !r.until);
  const quiet = run?.engine && isQuiet(run) ? open.filter((r) => approvals.isShared(r.id)).length : 0;
  const times = pending.flatMap((r) => r.until ?? []);
  const later = times.length ? { later: Math.min(...times) } : {};
  if (open.length)
    return {
      pending: open.length,
      ...later,
      ...(quiet && { quiet }),
      ask: askLabel(open[0]),
      request: firstRequest(open[0]),
    };
  if (pending.length) return { pending: 0, ...later };
  // Not while it works, because the turn may change the plan.
  return plans.ready && !session.running && !session.readOnly ? { pending: 1, ask: 'Build plan' } : { pending: 0 };
}

const linksOf = ({
  spawnedBy,
  sideOf,
  archived,
}: AgentSession): Pick<LiveChat, 'spawnedBy' | 'sideOf' | 'archived'> => ({
  ...(spawnedBy && { spawnedBy }),
  ...(sideOf && { sideOf }),
  ...(archived && { archived: true as const }),
});

export function summary(chat: AgentSession, { stalled, unseen, quietTurns, run, refresh }: SummaryInputs): LiveChat {
  const s = chat.state;
  const todos = latestTodos(s.events);
  const progress = todos && todoCount(todos);
  const scan = scanOf(chat);
  const agentList = liveAgents(scan.agents);
  const commands = waitedFor(s.session.shells).length;
  const firstPrompt = scan.firstUser;
  const { cost, spend } = costsOf(s.events, new Date().setHours(0, 0, 0, 0));
  return {
    id: chat.id,
    sessionId: s.session.sessionId,
    ...(chat.firstSession && chat.firstSession !== s.session.sessionId && { firstSession: chat.firstSession }),
    ...linksOf(chat),
    cwd: chat.cwd,
    ...(s.session.workDir && { workDir: s.session.workDir }),
    title: chat.title || (firstPrompt ? chatTitle(firstPrompt.text) : 'New chat'),
    running: s.session.running,
    agents: agentList.length,
    ...(agentList.length > 0 && { agentList }),
    ...(commands > 0 && { commands }),
    ...nowField(scan.status),
    ...asksField(chat, run),
    status: s.status,
    lastActive: lastActive(chat),
    mcpFailed: s.session.mcp.filter((m) => MCP_BAD.includes(m.status)).length,
    cost,
    ...(Object.keys(spend.week).length > 0 && { spend }),
    stalled,
    ...(chat.failed && { failed: true }),
    ...(unseen && { unseen: true }),
    ...(quietTurns && { quietTurns }),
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
