import { chatTitle as chatTitleOf } from '../../../../shared/util';
import type { Turn } from '../../chat/transcript/turns';

export function briefTitle(chatTitle: string | undefined, turns: Turn[]) {
  return chatTitle || chatTitleOf(turns[0]?.prompt ?? '') || 'New chat';
}

export function briefHasChanges(uncommitted: boolean, turns: Turn[]) {
  return uncommitted || turns.some((t) => t.files.length > 0);
}
