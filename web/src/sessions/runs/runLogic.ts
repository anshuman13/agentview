import type { ChatRun, LiveChat, LiveNow, RoundOutcome } from '../../../../shared/protocol';
import { clock } from '../../../../shared/util';
import { hhmm } from '../../../../shared/build/build';
import { plural } from '../../ui/util';
import { firstRound, nextRound, roundText } from '../../../../shared/build/runText';

const KIND: Record<ChatRun['kind'], string> = { tries: 'Tries', job: 'Job', build: 'Build' };

export function runLine(run: ChatRun) {
  if (run.state === 'paused') return run.why ? `Paused · ${run.why}` : 'Paused';
  if (run.kind === 'tries') return `Tries · ${run.tries?.filter((t) => !t.dropped).length ?? 0} chats`;
  if (run.kind === 'build') return buildLine(run);
  return `Job · ${run.branch}`;
}

export function buildLine(run: Pick<ChatRun, 'progress' | 'until' | 'phase' | 'why'>) {
  if (run.why) return `Build · ${run.why}`;
  const step =
    run.phase === 'spec'
      ? 'writing the spec'
      : run.phase === 'recap'
        ? 'writing the recap'
        : run.phase === 'more'
          ? 'finding more work'
          : `${run.progress ?? '0 of 0'} done`;
  return `Build · ${step}${run.until ? ` · until ${hhmm(run.until)}` : ''}`;
}

export function buildHead(run: Pick<ChatRun, 'kind' | 'phase' | 'progress' | 'task' | 'until'>) {
  if (run.kind !== 'build') return null;
  const [done, total] = (run.progress ?? '').split(' of ').map(Number);
  const line = run.task;
  const task = !total
    ? 'Starting'
    : done >= total
      ? `All ${total} tasks done`
      : [`Task ${done + 1} of ${total}`, line].filter(Boolean).join(' · ');
  const step =
    run.phase === 'spec'
      ? 'Writing the spec'
      : run.phase === 'recap'
        ? 'Writing the recap'
        : run.phase === 'more'
          ? 'Finding more work'
          : task;
  return `${step}${run.until ? ` · until ${hhmm(run.until)}` : ''}`;
}

export type HeaderState = { text: string; tone: 'running' | 'needs' | 'failed' | 'warn' | 'idle' };

export function headerState(
  chat: Pick<LiveChat, 'pending' | 'failed' | 'stalled' | 'running' | 'status' | 'agentList'> & {
    run?: Pick<NonNullable<LiveChat['run']>, 'state' | 'why' | 'nextAt'>;
  },
): HeaderState {
  const agents = chat.agentList?.length ?? 0;
  const { run } = chat;
  if (chat.pending > 0) return { text: 'Needs you', tone: 'needs' };
  if (chat.failed) return { text: 'Failed', tone: 'failed' };
  if (chat.stalled) return { text: 'No activity for 10 min', tone: 'failed' };
  if (chat.running) return { text: 'Working', tone: 'running' };
  if (agents) return { text: `Running · ${agents} ${agents === 1 ? 'agent' : 'agents'}`, tone: 'running' };
  if (run?.state === 'paused') return { text: run.why ? `Paused · ${run.why}` : 'Paused', tone: 'warn' };
  if (run) return { text: nextRound(run.nextAt), tone: 'idle' };
  return { text: 'Idle', tone: 'idle' };
}

export const agentChipCount = (all: number, running: number) => running || all;

export type LoopNow = {
  title: string;
  at: number | null;
  source: 'status' | 'round' | 'none';
  next?: string;
  stepsLeft?: number;
};

export function loopNow(run: ChatRun, now?: LiveNow): LoopNow {
  const last = run.rounds.at(-1);
  if (now && now.at >= run.startedAt && (!last || now.at >= last.at)) {
    return {
      title: now.text,
      at: now.at,
      source: 'status',
      ...(now.next?.length && { next: now.next[0], stepsLeft: now.next.length }),
    };
  }
  if (last) return { title: roundText(last), at: null, source: 'round' };
  return { title: firstRound(run.nextAt), at: null, source: 'none' };
}

export const nowMeta = (now: Pick<LoopNow, 'at' | 'next' | 'stepsLeft'>) =>
  [now.at && clock(now.at), now.next && `Next: ${now.next}`, now.stepsLeft && `${plural(now.stepsLeft, 'step')} left`]
    .filter(Boolean)
    .join(' · ');

export const stoppedText = (run: Pick<ChatRun, 'kind'>) => `${KIND[run.kind]} stopped`;

export const OUTCOME_DOT: Record<RoundOutcome, string> = {
  blocked: 'warn',
  question: 'warn',
  failed: 'bad',
  done: 'ok',
  quiet: '',
  progress: '',
};

export const askLine = (run: LiveChat['run']) =>
  run?.needsYou && (run.outcome === 'question' || run.outcome === 'blocked') ? run.line : undefined;
