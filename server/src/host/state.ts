import path from 'node:path';
import type { ServerMessage } from '../../../shared/protocol.js';
import type { AgentSession } from '../session/session.js';
import type { PersistedChat } from './restore/restore.js';

export { PORT } from '../config.js';
// biome-ignore lint/style/noProcessEnv: the host's start folder, defaulting to its cwd unlike index.ts
export const PROJECT = path.resolve(process.argv[2] ?? process.env.PROJECT_DIR ?? process.cwd());

export const apis = new Set<(v: unknown) => void>();
export const push = (v: unknown) => {
  for (const send of apis) send(v);
};
export const broadcast = (m: ServerMessage, chat?: AgentSession) => push({ chat: chat?.id ?? null, m });

export const live = new Map<string, { chat: AgentSession; watcher: { close(): void } }>();

// The sessions of build tasks that run now. They are no chats: no list, sweep or restore includes them.
export const tasks = new Map<string, AgentSession>();

export const hub = {
  serving: false,
  counts: {} as Record<string, number>,
  desktopAt: 0,
  lastViewed: undefined as AgentSession | undefined,
  restarting: null as NodeJS.Timeout | null,
  // Saved chats not reopened yet; an exit during the restore keeps them for the next one.
  unrestored: [] as PersistedChat[],
  // Set by persist.ts, which imports the runs and so cannot be imported by listing.ts.
  runsChanged: (): void => undefined,
  // Set by chats.ts, for a build whose chat was closed.
  openSaved: (_sessionId: string): Promise<AgentSession> => Promise.reject(new Error('No chat can open yet')),
  // Set by cardSketches.ts, for a sketch that the chat was drawing.
  chatClosed: (_chat: AgentSession): void => undefined,
};

export const viewers = (chat: AgentSession) => hub.counts[chat.id] ?? 0;
export const bySession = (sessionId: string | null) =>
  [...[...live.values()].map((l) => l.chat), ...tasks.values()].find((c) => c.state.session.sessionId === sessionId);
export const get = (id: string) => {
  const chat = live.get(id)?.chat ?? tasks.get(id);
  if (!chat) throw new Error('This chat was closed');
  return chat;
};
