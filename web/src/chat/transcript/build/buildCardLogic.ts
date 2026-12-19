import { specSlug } from '../../../../../shared/build/specTasks';
import type { BuildCardState, SpawnedBuild } from '../../../../../shared/protocol';

export type BuildCardInput = { spec?: string; request?: string };
export type BuildCardOpen = { chat: string } | { session: string } | null;
// Build all on a spec waiting for approval, Resume on a paused or blocked build, while its chat is open.
export type BuildCardResume = { chat: string; run: string; label: 'Build all' | 'Resume' } | null;
export type BuildCard = {
  title: string;
  status: string;
  tasks: string;
  round: string;
  open: BuildCardOpen;
  found: boolean;
  resume: BuildCardResume;
  // The full path of the build's spec once its run has one, for Open spec.
  spec: string | null;
};

const STATUS: Record<BuildCardState, string> = {
  spec: 'Writing spec',
  approval: 'Waiting for approval',
  running: 'Running',
  paused: 'Paused',
  needs: 'Needs you',
  done: 'Done',
  stopped: 'Stopped',
};

const chatIdOf = (result: string | null | undefined) => (result ? /new chat \(([^)]+)\)/.exec(result)?.[1] : undefined);

function taskText({ state, done, total }: SpawnedBuild) {
  if (!total) return '';
  if (state === 'done' || state === 'stopped') return `${done} of ${total} tasks`;
  if (state === 'running' || state === 'needs' || state === 'paused')
    return `Task ${Math.min(done + 1, total)} of ${total}`;
  return `${total} tasks`;
}

// The last round, left out while the spec waits or is written: that round's line is the spec agent's own summary, whose
// task count can be stale beside the count read from the spec's task lines.
const roundOf = (b: SpawnedBuild) => (b.state === 'approval' || b.state === 'spec' ? '' : (b.round ?? ''));

const resumeOf = (b: SpawnedBuild): BuildCardResume =>
  b.chatId && b.runId && (b.state === 'approval' || b.state === 'paused' || b.state === 'needs')
    ? { chat: b.chatId, run: b.runId, label: b.state === 'approval' ? 'Build all' : 'Resume' }
    : null;

// The card for the index-th start_build call in a chat: matched by the chat id its result names, else by order.
export function buildCard(
  input: BuildCardInput,
  result: string | null | undefined,
  index: number,
  builds: SpawnedBuild[],
): BuildCard {
  const title = input.spec
    ? specSlug(input.spec)
    : (input.request ?? '').split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
  const chat = chatIdOf(result);
  const build = (chat && builds.find((b) => b.chatId === chat)) || builds[index];
  if (!build)
    return {
      title,
      status: result ?? 'Starting',
      tasks: '',
      round: '',
      open: chat ? { chat } : null,
      found: false,
      resume: null,
      spec: null,
    };
  return {
    title,
    status: STATUS[build.state],
    tasks: taskText(build),
    round: roundOf(build),
    open: build.chatId ? { chat: build.chatId } : { session: build.sessionId },
    found: true,
    resume: resumeOf(build),
    spec: build.spec ?? null,
  };
}

export type BuildRow = {
  sessionId: string;
  chatId?: string;
  title: string;
  status: string;
  needs: boolean;
  meta: string;
  spec?: string;
  resume: BuildCardResume;
};

export const openBuilds = (builds: SpawnedBuild[]) => builds.filter((b) => b.state !== 'done' && b.state !== 'stopped');

// Every build a chat started, finished ones too, as indented rows under its Sessions row and in the build bar: title,
// task, state and last round, with Build all or Resume.
export const buildRows = (builds: SpawnedBuild[]): BuildRow[] =>
  builds.map((b) => ({
    sessionId: b.sessionId,
    ...(b.chatId && { chatId: b.chatId }),
    title: b.title || 'Build',
    status: STATUS[b.state],
    needs: b.state === 'needs' || b.state === 'approval',
    meta: [taskText(b), roundOf(b)].filter(Boolean).join(' · '),
    ...(b.spec && { spec: b.spec }),
    resume: resumeOf(b),
  }));
