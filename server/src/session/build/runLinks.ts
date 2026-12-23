import type { RunOp } from '../../../../shared/protocol.js';
import type { TurnResult } from '../../agent/types.js';
import { STOPPED_BY_YOU, WAITING, roundResult } from './runs.js';
import type { AgentSession } from '../session.js';

export class RunLinks {
  constructor(private s: AgentSession) {}

  waitingOnUser(on: boolean) {
    const { runs } = this.s;
    const run = runs.jobFor(this.s.id);
    if (on && run?.state === 'running') runs.update(run.id, { state: 'paused', why: WAITING });
    else if (!on && run?.why === WAITING) runs.update(run.id, { state: 'running', why: '' });
  }

  endAll() {
    const { runs, id } = this.s;
    const job = runs.jobFor(id);
    if (job?.review !== 'pending') runs.end(job?.id, 'chat closed');
    for (const r of runs.list())
      if (r.kind === 'build' && !r.engine && r.chatId === id && r.state !== 'done') runs.end(r.id, 'chat closed');
  }

  control(run: string, op: RunOp) {
    const { runs } = this.s;
    if (runs.get(run)?.kind === 'build') return this.s.build.control(op);
    if (op !== 'stop') return;
    if (runs.jobFor(this.s.id)?.id === run) {
      runs.end(run, STOPPED_BY_YOU);
      return void this.s.interrupt();
    }
  }

  record(r: TurnResult) {
    const { runs, state, turn } = this.s;
    const result = {
      ...roundResult(r.text, { failed: turn.lastError }),
      tokens: turn.tokens,
      sessionId: state.session.sessionId ?? undefined,
    };
    const job = runs.jobOfSession(state.session.sessionId) ?? runs.jobFor(this.s.id);
    if (job) {
      runs.update(job.id, { chatId: this.s.id });
      runs.addRound(job.id, { n: job.rounds.length + 1, ...result });
      this.s.onJobTurn?.(job.id, turn.lastError);
    }
    const build = runs.buildFor(this.s.id);
    if (build) {
      if (!build.clearing) {
        const task = build.phase === 'task' ? build.task : undefined;
        runs.addRound(build.id, { n: build.rounds.length + 1, ...result, ...(task && { task }) });
      }
      void this.s.build.record(result.outcome, turn.lastError, Boolean(r.interrupted), r.passing, r.text);
    }
  }
}
