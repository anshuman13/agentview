import os from 'node:os';
import path from 'node:path';
import type { ChatEvent, SpawnLink, SubVia } from '../../../shared/protocol.js';
import { jsonFile } from '../../../shared/node/json.js';
import { groupOf } from './subChats.js';

type Spawned = Record<string, SpawnLink>;

const store = jsonFile<Spawned>(path.join(os.homedir(), '.mekk', 'spawned.json'), {});

const ofKind = (links: Spawned, kind: SpawnLink['kind']): Spawned =>
  Object.fromEntries(Object.entries(links).filter(([, l]) => l.kind === kind));

export const listSpawned = async () => ofKind(await store.read(), 'build');

export const listSides = async () => ofKind(await store.read(), 'side');

// Records that child was started by parent. A child never gets a second parent and never links to itself.
// A build started from a build chat belongs to the chat that started that one, so rows stay one level deep.
export async function linkSpawned(child: string, parent: string, at = Date.now()) {
  const mine = await groupOf(parent);
  return store.update((links) => {
    const builds = ofKind(links, 'build');
    const top = mine.map((m) => builds[m]?.parent).find(Boolean) ?? parent;
    return links[child] || child === top ? links : { ...links, [child]: { parent: top, kind: 'build', at } };
  });
}

// A side chat belongs to the chat it was copied from, also when that is a build.
export const linkSide = (child: string, parent: string, at = Date.now()) =>
  store.update((links) =>
    links[child] || child === parent ? links : { ...links, [child]: { parent, kind: 'side', at } },
  );

export const spawnedOf = async (parent: string) =>
  Object.entries(await listSpawned())
    .filter(([, l]) => l.parent === parent)
    .sort(([, a], [, b]) => a.at - b.at)
    .map(([child]) => child);

// The builds and side chats that these chats started.
export const startedBy = async (ids: string[]) =>
  Object.entries(await store.read())
    .filter(([child, l]) => ids.includes(l.parent) && !ids.includes(child))
    .map(([child]) => child);

// A chat that a deleted one started stays, without the link.
export const forgetSpawned = (ids: string[]) =>
  store.update((links) =>
    Object.fromEntries(Object.entries(links).filter(([c, l]) => ![c, l.parent].some((x) => ids.includes(x)))),
  );

export async function rowOf(id: string) {
  const links = await listSpawned();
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

export function continuations(chain: ChainMember[], endedAt: number | null) {
  const cleared = chain.filter((m) => m.via === 'clear').map((m) => ({ sessionId: m.sessionId, resumed: false }));
  const last = chain.filter((m) => m.via !== 'clear').at(-1);
  const resumed = endedAt != null && last && last.lastModified > endedAt + 60_000;
  return [...(resumed ? [{ sessionId: last.sessionId, resumed: true }] : []), ...cleared];
}

export const firstUserAfter = (events: ChatEvent[], at: number) =>
  events.find((e): e is Extract<ChatEvent, { kind: 'user' }> => e.kind === 'user' && e.at > at)?.text;
