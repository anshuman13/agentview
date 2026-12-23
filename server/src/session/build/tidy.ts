import type { ChatRun } from '../../../../shared/protocol.js';
import { helperWorktrees } from '../../agent/claude/sessions/bin.js';
import { removeMergedHelper, removeTaskTree } from '../../workspace/worktrees.js';
import { log } from '../../log.js';
import type { AgentSession } from '../session.js';
import type { EngineBuild } from './engine/runner.js';

// After each task and at the end of a build: removes the worktrees of its helpers whose commits are on the checkout.
// A new worktree has no commits yet and looks merged, so nothing goes while a helper runs.
export async function tidyHelpers(s: AgentSession, run: ChatRun) {
  const now = s.state.session.sessionId;
  const sessions = [...new Set([...(run.sessions ?? []), ...(now ? [now] : [])])];
  s.runs.update(run.id, { sessions });
  if (s.state.events?.some((e) => e.kind === 'agent' && e.status === 'running')) return;
  try {
    for (const id of sessions) for (const w of await helperWorktrees(id)) await removeMergedHelper(s.cwd, w);
  } catch (err) {
    log('build', 'helper worktrees', err);
  }
}

// Removes the worktrees of these tasks of a build on the engine, and returns the tasks whose worktree is gone. One with
// uncommitted files or a commit that is not on the build's branch stays.
export async function tidyTasks(b: EngineBuild, tasks: { n: number }[]) {
  const gone: number[] = [];
  for (const { n } of tasks) {
    const tree = b.trees?.[n];
    if (!tree) continue;
    const removed = await removeTaskTree(b.cwd, tree).catch((err) => {
      log('build', `could not remove the worktree of task ${n}`, err);
      return false;
    });
    if (removed) gone.push(n);
  }
  return gone;
}
