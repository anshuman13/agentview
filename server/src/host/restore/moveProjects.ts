import { inside } from '../../../../shared/util.js';
import { moveProject } from '../../workspace/mekk.js';
import { listRepos } from '../../workspace/worktrees.js';
import { runs } from '../listing.js';
import { busy } from './restore.js';
import { PROJECT, live } from '../state.js';

// A chat or an open run in the project, or in a worktree inside it.
const working = (dir: string) =>
  runs.list().some((r) => r.state !== 'done' && [r.cwd, r.repo, r.worktree].some((d) => d && inside(d, dir))) ||
  [...live.values()].some(({ chat }) => inside(chat.cwd, dir) && (busy(chat) || runs.activeFor(chat.id)));

let started = false;

// Before the saved chats are back it is not known what runs, so a project opened by then waits for moveProjects.
export const moveOpened = async (dir: string) => {
  if (started) await moveProject(dir, () => working(dir));
};

export async function moveProjects() {
  started = true;
  for (const dir of new Set([PROJECT, ...(await listRepos()).map((r) => r.cwd)])) await moveOpened(dir);
}
