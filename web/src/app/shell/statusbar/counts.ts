import { useMemo } from 'react';
import { appCounts, type CountChat } from '../../../../../shared/workspace/counts';
import type { LiveChat } from '../../../../../shared/protocol';
import { headerState } from '../../../sessions/runs/runLogic';
import { useMcpHidden } from '../../../ops/mcpShown';
import { chatState as sessionState } from '../../../sessions/pickers/folders';
import { useStore } from '../../store';

export const countChat = (c: LiveChat, seen: Record<string, number>): CountChat => ({
  id: c.id,
  state: sessionState({ live: c }, seen),
  tone: headerState(c).tone,
  runNeeds: c.run?.needsYou ?? false,
  agents: c.agentList?.length ?? 0,
});

export function useCounts() {
  const live = useStore((s) => s.live);
  const viewing = useStore((s) => s.session.id);
  const seen = useStore((s) => s.seen);
  const attention = useStore((s) => s.attention.length);
  const mcp = useStore((s) => s.session.mcp);
  const hidden = useMcpHidden();
  return useMemo(
    () => appCounts({ chats: live.map((c) => countChat(c, seen)), viewing, attention, mcp, hidden }),
    [live, viewing, seen, attention, mcp, hidden],
  );
}
