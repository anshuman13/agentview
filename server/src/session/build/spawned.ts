import os from 'node:os';
import path from 'node:path';
import type { ChatEvent, SpawnLink, SubVia } from '../../../../shared/protocol.js';
import { jsonFile } from '../../../../shared/node/json.js';
import { groupOf } from './subChats.js';

type Spawned = Record<string, SpawnLink>;

const store = jsonFile<Spawned>(path.join(os.homedir(), '.agentview', 'spawned.json'), {});

export const listSpawned = () => store.read();

// Records that child was started by parent. A child never gets a second parent and never links to itself.
// A build started from a build chat belongs to the chat that started that one, so rows stay one level deep.
export async function linkSpawned(child: string, parent: string, at = Date.now()) {
  const mine = await groupOf(parent);
  return store.update((links) => {
    const top = mine.map((m) => links[m]?.parent).find(Boolean) ?? parent;
    return links[child] || child === top ? links : { ...links, [child]: { parent: top, kind: 'build', at } };
  });
}

// Chats parent started, oldest first.
export const spawnedOf = async (parent: string) =>
  Object.entries(await store.read())
    .filter(([, l]) => l.parent === parent)
    .sort(([, a], [, b]) => a.at - b.at)
    .map(([child]) => child);

// Every session of id's row: the chat that started id's chat when it is a build (one level), else id's chat (groupOf),
// then the chats of the builds any of them started, each with its own sub-chats. Archive and Restore move them together.
export async function rowOf(id: string) {
  const links = await store.read();
  const mine = await groupOf(id);
  const parent = mine.map((m) => links[m]?.parent).find(Boolean);
  const own = parent ? await groupOf(parent) : mine;
  const builds = Object.entries(links)
    .filter(([child, l]) => own.includes(l.parent) && !own.includes(child))
    .sort(([, a], [, b]) => a.at - b.at);
  const rest = await Promise.all(builds.map(([child]) => groupOf(child)));
  return [...new Set([...own, ...rest.flat()])];
}

type ChainMember = { sessionId: string; via?: SubVia; lastModified: number };

// The sessions of a build chat the user typed in after the build: each /clear sub-chat, and the session the build
// left off in once it was written to more than a minute after the run ended. Build task sessions stay folded.
export function continuations(chain: ChainMember[], endedAt: number | null) {
  const cleared = chain.filter((m) => m.via === 'clear').map((m) => ({ sessionId: m.sessionId, resumed: false }));
  const last = chain.filter((m) => m.via !== 'clear').at(-1);
  const resumed = endedAt != null && last && last.lastModified > endedAt + 60_000;
  return [...(resumed ? [{ sessionId: last.sessionId, resumed: true }] : []), ...cleared];
}

// The text of the first message the user sent after at.
export const firstUserAfter = (events: ChatEvent[], at: number) =>
  events.find((e): e is Extract<ChatEvent, { kind: 'user' }> => e.kind === 'user' && e.at > at)?.text;
