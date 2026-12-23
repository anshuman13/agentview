import type { ChatRun } from '../../../../../shared/protocol.js';
import { helperWorktrees } from '../../../agent/claude/sessions/bin.js';
import { log } from '../../../log.js';
import { removeMergedHelper } from '../../../workspace/worktrees.js';
import type { AgentSession } from '../../session.js';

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
