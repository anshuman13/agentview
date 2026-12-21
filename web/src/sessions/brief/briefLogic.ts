import { chatTitle as chatTitleOf } from '../../../../shared/util';
import type { Turn } from '../../chat/transcript/turns';

/** The chat's own title, else one from the first prompt. */
export function briefTitle(chatTitle: string | undefined, turns: Turn[]) {
  return chatTitle || chatTitleOf(turns[0]?.prompt ?? '') || 'New chat';
}

/** The review reads the working tree, which can hold edits older than the loaded events. */
export function briefHasChanges(uncommitted: boolean, turns: Turn[]) {
  return uncommitted || turns.some((t) => t.files.length > 0);
}
