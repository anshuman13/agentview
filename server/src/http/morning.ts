import { needsState } from '../../../shared/chat/needsYou.js';
import type { MorningChats } from '../../../shared/hub/types.js';
import type { ChatRun, LiveChat } from '../../../shared/protocol.js';
import { STOPPED_BY_YOU } from '../session/build/runs.js';

// What the hub's morning notification says about chats and builds.
export function morningChats(chats: LiveChat[], runs: ChatRun[], since: number): MorningChats {
  const waits = chats.filter((c) => needsState(c) === 'needs').sort((a, b) => a.lastActive - b.lastActive);
  const built = runs.filter(
    (r) => r.kind === 'build' && r.state === 'done' && (r.endedAt ?? 0) >= since && r.why !== STOPPED_BY_YOU,
  );
  return {
    chats: waits.map((c) => ({
      id: c.id,
      title: c.title || 'A chat',
      ask: c.request?.id ?? `${c.run?.id ?? ''}:${c.run?.round ?? c.lastActive}`,
      question: c.request?.kind === 'question',
    })),
    built: [...new Set(built.map((r) => r.title))],
  };
}
