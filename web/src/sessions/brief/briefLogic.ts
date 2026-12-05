import { chatTitle as chatTitleOf } from '../../../../shared/util';
import type { Turn } from '../../chat/transcript/turns';

export type BriefState = 'waiting' | 'stopping' | 'running' | 'idle';

/** The newest reply in the chat, for the status line. */
export function lastReplyOf(turns: Turn[]) {
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].reply) return turns[i].reply;
}

/** The steps the last turn reported done through set_status. */
export function doneStepsOf(turns: Turn[]) {
  return (turns.at(-1)?.notes ?? []).filter((n) => n.kind === 'done' && n.id.endsWith(':done'));
}

/** A pending question wins over stopping, which wins over running. */
export function briefState(waiting: boolean, stopping: boolean, running: boolean): BriefState {
  return waiting ? 'waiting' : stopping ? 'stopping' : running ? 'running' : 'idle';
}

/** The chat's own title, else one from the first prompt. */
export function briefTitle(chatTitle: string | undefined, turns: Turn[]) {
  return chatTitle || chatTitleOf(turns[0]?.prompt ?? '') || 'New chat';
}

/** The review reads the working tree, which can hold edits older than the loaded events. */
export function briefHasChanges(uncommitted: boolean, turns: Turn[]) {
  return uncommitted || turns.some((t) => t.files.length > 0);
}

