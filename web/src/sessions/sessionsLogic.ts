import type { Worktree } from '../../../shared/protocol';
import { chatFinder, type ChatSession, type Folder } from './pickers/folders';

// The Workspace sidebar's folders that match the search: a folder whose name or branch matches keeps everything,
// else only its matching chats and worktrees, marked as a hit so it shows open.
export function filterFolders(folders: Folder[], chats: ChatSession[], filter: string): Folder[] {
  const find = chatFinder(filter, chats);
  if (!find.active) return folders;
  return folders.flatMap((d): Folder[] => {
    if (find.match(d.name, undefined, d.repo?.branch)) return [d];
    const kept = d.chats.filter((s) => find.match(s.title, s.sessionId, d.name, s.gitBranch));
    const trees = d.trees.filter((w) => find.match(w.name, undefined));
    return kept.length || trees.length ? [{ ...d, chats: kept, trees, hit: true }] : [];
  });
}

// The confirm text for removing a worktree; the branch is kept.
export const removeTreeAsk = (w: Worktree) => ({
  title: `Remove this ${w.project} worktree?`,
  detail: w.name,
  warning: `${w.dirty ? `${w.dirty} uncommitted ${w.dirty === 1 ? 'change' : 'changes'} will be lost. ` : ''}The folder is deleted, the branch is kept.`,
  action: 'Remove',
});
