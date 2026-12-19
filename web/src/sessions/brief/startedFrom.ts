import type { SavedSession } from '../../../../shared/protocol';

type Chat = Pick<SavedSession, 'sessionId' | 'title' | 'parentId' | 'spawnedBy'>;

// A build chat's link back to the chat that started it: the parent row's title and its root session, which opens the parent's latest sub-chat.
// Before the build chat's own session is saved, spawnedBy (the live chat's link) names the parent.
export function startedFrom(
  chats: Chat[],
  sessionId: string | null | undefined,
  spawnedBy?: string,
): { text: string; sessionId: string } | null {
  const early = spawnedBy ? { text: 'Started from another chat', sessionId: spawnedBy } : null;
  if (!sessionId) return early;
  const byId = new Map(chats.map((c) => [c.sessionId, c]));
  const self = byId.get(sessionId);
  const root = byId.get(self?.parentId ?? sessionId);
  const parentId = root?.spawnedBy;
  if (!parentId) return early;
  const at = byId.get(parentId);
  const parent = byId.get(at?.parentId ?? parentId) ?? at;
  return { text: `Started from ${parent?.title || 'another chat'}`, sessionId: parent?.sessionId ?? parentId };
}
