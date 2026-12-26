import { z } from 'zod';
import type os from 'node:os';
import type { ChatRun, ClientMessage, LiveChat } from '../../../shared/protocol.js';
import type { Host } from '../host/client.js';
import type { Client } from './clients.js';
import type { apkShare } from '../integrations/appUpdate/apkShare.js';
import type { Sources } from '../integrations/attention.js';

export type RouteDeps = {
  host: Pick<Host, 'notify' | 'req'>;
  chats: () => Map<string, LiveChat>;
  runs: () => ChatRun[];
  lastViewed: () => string;
  bySession: (sessionId: string | null) => string | undefined;
  closeByUser: (id: string) => Promise<void>;
  restart: (now: boolean, force: boolean, timeoutMs?: number) => Promise<unknown>;
  streams: { get: (cid: string) => Client | undefined };
  // A promise for the commands whose sender waits for the agent host's answer.
  handleCommand: (client: Client, msg: ClientMessage, target?: string) => Promise<unknown> | undefined;
  openEvents: (req: Request, url: URL, chat: string, found?: boolean) => Response;
  attentionSources: (extra?: string[]) => Sources;
  allowedPeer: (addr?: string) => boolean;
  networkInterfaces: typeof os.networkInterfaces;
  PORT: number;
  apk: Pick<ReturnType<typeof apkShare>, 'version' | 'file' | 'peerBuilt'>;
};

// ip: the address the request comes from, as requester() works it out.
export type Ctx = { req: Request; ip: string; url: URL; method: string; body: unknown };
export type ChatCtx = Ctx & { chat: LiveChat };
export type RouteReply = { status: number; body: unknown } | { status: number; text: string };
// body: true or a method reads a JSON object body; a zod schema also validates it, and a body that fails is a 400.
// A JSON object body whose handler checks the fields itself.
export const objectBody = z.record(z.string(), z.unknown());

// max: the most bytes a body may have, 1 MB without it.
export type Entry<C> = { run: (c: C) => unknown; body?: boolean | string | z.ZodType; max?: number };
export type Prefix<C> = Entry<C> & { prefix: string };
export function entry<C, S extends z.ZodType>(
  run: (c: C & { body: z.output<S> }) => unknown,
  body: S,
  max?: number,
): Entry<C>;
export function entry<C>(run: Entry<C>['run'], body?: boolean | string): Entry<C>;
export function entry<C>(run: Entry<C>['run'], body?: Entry<C>['body'], max?: number): Entry<C> {
  return { run, body, max };
}

export const currentChat = (d: Pick<RouteDeps, 'chats' | 'lastViewed'>, url: URL) =>
  d.chats().get(url.searchParams.get('chat') ?? '') ?? d.chats().get(d.lastViewed());

// A write naming a chat that has closed must not fall back to the last viewed chat's repo.
const isWrite = (path: string) =>
  path.startsWith('/api/git/') ||
  path.startsWith('/api/gh/') ||
  path.startsWith('/api/fs/') ||
  path.startsWith('/api/findings/') ||
  path === '/api/file';
export const goneChat = (d: Pick<RouteDeps, 'chats'>, url: URL, method: string) => {
  const id = url.searchParams.get('chat');
  return Boolean(id) && method !== 'GET' && method !== 'HEAD' && isWrite(url.pathname) && !d.chats().has(id ?? '');
};
