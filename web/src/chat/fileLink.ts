export type OpenFrom = { path: string; chat: string; session: string | null };

type Chat = { id: string; sessionId: string | null };

export const fileLinkUi = (path: string, line: number | null, shown: Chat) => ({
  openFile: path,
  openLine: line || null,
  openFrom: { path, chat: shown.id, session: shown.sessionId },
  follow: false,
});

// The chat to read the open file through: the transcript's chat when the file came from a link, found by session so
// a host restart (new live ids) still reaches it; undefined means the shown chat.
export const fileChat = (openFile: string | null, from: OpenFrom | null | undefined, live: Chat[]) => {
  if (!from || from.path !== openFile) return undefined;
  return (from.session && live.find((c) => c.sessionId === from.session)?.id) || from.chat;
};
