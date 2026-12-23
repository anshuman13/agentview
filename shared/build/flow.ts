import type { ChatRun, LiveAgent, TaskCommit, TaskProof } from '../protocol.js';
import { ANSWERED } from './build.js';
import { DOING, splitReason, taskLines } from './specTasks.js';

export const FLOW_STEPS = ['build', 'test', 'evaluate', 'merge'] as const;
export type FlowStep = (typeof FLOW_STEPS)[number];

export type FlowTask = {
  // Its place in the spec's list, set aside tasks counted.
  n: number;
  text: string;
  // working: a live agent is on it, or the main agent takes in what its helper made. started: marked in progress, nobody on it now. built: waits for its test.
  state: 'merged' | 'working' | 'started' | 'built' | 'blocked' | 'waiting';
  // "Main agent" or "Helper 2", only while it works on the task.
  agent?: string;
  // The helper's subagent.
  agentId?: string;
  // What its helper and the main agent do, else what the spec line names.
  step?: FlowStep;
  // "Round 2 of 3: 2 of 9 checks failed".
  loop?: string;
  // Why it is blocked.
  why?: string;
  // Blocked until you answer or resume; a task set aside with [~] is blocked without it.
  needs?: boolean;
  // What a merged task has to show, for tasks the run saw ticked: its commits, or why there are none.
  commits?: TaskCommit[];
  noCommit?: string;
};

export type FlowLane = {
  // The ### heading over its tasks, empty without one.
  title: string;
  merged: number;
  // Starts when the other lanes are done.
  alone?: boolean;
  tasks: FlowTask[];
};

export type BuildFlow = {
  lanes: FlowLane[];
  merged: number;
  total: number;
  agents: number;
  // The tasks being tested or evaluated, and those next in line for it.
  testing: string[];
  next: string[];
};

// A task goes back at most until this round, then it is blocked.
const MAX_ROUNDS = 3;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

type Line = { lane: string; text: string; box: string; doing: boolean; built: boolean; step?: FlowStep; loop?: string };

function readMarker(marker: string) {
  const [first, ...rest] = marker.split(',').map((p) => p.trim().toLowerCase());
  const step = FLOW_STEPS.find((s) => s === first);
  const round = rest.map((p) => /^round (\d+)$/.exec(p)?.[1]).find(Boolean);
  const failed = rest.map((p) => /^(\d+ of \d+) failed$/.exec(p)?.[1]).find(Boolean);
  const loop = [
    round && +round > 1 ? `Round ${round} of ${Math.max(MAX_ROUNDS, +round)}` : '',
    failed ? `${failed} checks failed` : '',
  ].filter(Boolean);
  return { built: first === 'built', ...(step && { step }), ...(loop.length && { loop: loop.join(': ') }) };
}

function readLines(markdown: string): Line[] {
  const out: Line[] = [];
  let inTasks = false;
  let lane = '';
  for (const { line, m, code } of taskLines(markdown)) {
    const h = code ? null : HEADING.exec(line);
    if (h && h[1].length < 3) {
      inTasks = /^tasks$/i.test(h[2]);
      lane = '';
    } else if (h && h[1].length === 3 && inTasks) lane = h[2];
    if (!m) continue;
    const marker = m[1] === ' ' ? DOING.exec(m[2]) : null;
    out.push({
      lane,
      text: m[2].replace(DOING, ''),
      box: m[1],
      doing: Boolean(marker),
      ...readMarker(marker?.[1] ?? ''),
    });
  }
  return out;
}

export const helperTask = (a: { description: string }) => Number(/^Task (\d+)\b/i.exec(a.description)?.[1] ?? 0);

// The helper has ended and the main agent looks at its work or merges it.
export const hasEnded = (step?: FlowStep) => step === 'evaluate' || step === 'merge';

// The open task the build chat itself is on: one past its build, else one marked in progress, else the first open one.
// While helpers work and it has no marked task it only waits for them, unless the run is stuck, which needs a place.
function mainTask(lines: Line[], helped: Set<number>, stuck: boolean) {
  const free = lines.map((l, i) => ({ l, i })).filter(({ l, i }) => l.box === ' ' && !helped.has(i + 1));
  const at =
    free.find(({ l }) => l.step && l.step !== 'build') ??
    free.find(({ l }) => l.doing && !l.built) ??
    free.find(({ i }) => (stuck || !helped.size) && i === lines.findIndex((l) => l.box === ' ') && !lines[i].built);
  return at ? at.i : -1;
}

// An open task no live agent is on.
function idleState(l: Line) {
  if (l.built) return 'built';
  return l.doing ? 'started' : 'waiting';
}

type FlowRun = Pick<ChatRun, 'state' | 'why' | 'phase' | 'proofs' | 'steps'> & {
  rounds?: { outcome: string; line: string }[];
};

// What a blocked task waits for: the question its last round asked, else why the run paused.
function blockedWhy(run: FlowRun, asks: boolean) {
  const last = run.rounds?.at(-1);
  if (asks) return 'Waits for your answer';
  return last && (last.outcome === 'blocked' || last.outcome === 'question')
    ? last.line
    : run.why.replace(/^Needs you: /, '');
}

const shownProof = (p?: TaskProof) =>
  p && { ...(p.commits.length && { commits: p.commits }), ...(p.why && { noCommit: p.why }) };

// A build's spec, run and live agents as lanes of tasks. `asks`: the build chat waits for an answer from you.
export function buildFlow(markdown: string, run: FlowRun, agents: LiveAgent[], asks = false): BuildFlow {
  const helpers = agents.filter((a) => helperTask(a) > 0).sort((a, b) => a.startedAt - b.startedAt);
  const lines = readLines(markdown).map((l, i) => {
    const step = run.steps?.[i + 1]?.step;
    const known = step && (hasEnded(step) || helpers.some((a) => helperTask(a) === i + 1));
    return known ? { ...l, step, doing: true, built: false } : l;
  });
  const onTask = (run.phase ?? 'task') === 'task' && run.state !== 'done';
  const stuck = onTask && (asks || (run.state === 'paused' && ANSWERED.includes(run.why)));
  const main =
    onTask && (stuck || run.state === 'running') ? mainTask(lines, new Set(helpers.map(helperTask)), stuck) : -1;

  const tasks = lines.map((l, i): FlowTask => {
    if (l.box === '~') return { n: i + 1, state: 'blocked', ...splitReason(l.text) };
    const base = { n: i + 1, text: l.text };
    if (l.box !== ' ') return { ...base, state: 'merged', ...shownProof(run.proofs?.find((p) => p.task === l.text)) };
    const shown = { ...base, ...(l.step && { step: l.step }), ...(l.loop && { loop: l.loop }) };
    const helper = helpers.findIndex((a) => helperTask(a) === i + 1);
    if (helper >= 0) return { ...shown, state: 'working', agent: `Helper ${helper + 1}`, agentId: helpers[helper].id };
    const takenIn = onTask && run.state === 'running' && hasEnded(run.steps?.[i + 1]?.step);
    if (i !== main && !takenIn) return { ...shown, state: idleState(l) };
    if (stuck && i === main) return { ...shown, state: 'blocked', needs: true, why: blockedWhy(run, asks) };
    return { ...shown, state: 'working', agent: 'Main agent' };
  });

  const lanes = new Map<string, FlowTask[]>();
  for (const t of tasks) {
    const lane = lines[t.n - 1].lane;
    lanes.set(lane, [...(lanes.get(lane) ?? []), t]);
  }
  const merged = (ts: FlowTask[]) => ts.filter((t) => t.state === 'merged').length;
  const texts = (pick: (t: FlowTask) => boolean) => tasks.filter(pick).map((t) => t.text);
  return {
    lanes: [...lanes].map(([title, ts]) => ({
      title,
      merged: merged(ts),
      ...(/\balone\b/i.test(title) && { alone: true }),
      tasks: ts,
    })),
    merged: merged(tasks),
    total: tasks.length,
    agents: new Set(tasks.flatMap((t) => t.agent ?? [])).size,
    testing: texts((t) => t.state === 'working' && (t.step === 'test' || t.step === 'evaluate')),
    next: texts((t) => t.state === 'built'),
  };
}
