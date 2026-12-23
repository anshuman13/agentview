import { removeTaskTree } from '../../workspace/worktrees.js';
import { log } from '../../log.js';
import type { EngineBuild } from './engine/runner.js';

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
