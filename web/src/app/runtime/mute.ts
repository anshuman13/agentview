import { rootOf } from '../store/roots';
import { save, storedStrings } from '../../ui/util';

// Slack's mute: a muted chat sends no "Claude finished" notification; "needs you" still comes, like a mention.
const KEY = 'agentview.muted';

const read = () => storedStrings(KEY);

// Muting acts on the chat's root, so every sub-chat of a muted chat is muted too.
export const isMuted = (sessionId: string | null | undefined) =>
  !!sessionId && read().some((x) => x === sessionId || x === rootOf(sessionId));

export function setMuted(sessionId: string, on: boolean) {
  const root = rootOf(sessionId);
  const rest = read().filter((x) => x !== sessionId && x !== root);
  save(KEY, on ? [...rest, root] : rest);
}
