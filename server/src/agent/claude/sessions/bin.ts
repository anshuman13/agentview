import os from 'node:os';
import path from 'node:path';
import { ARCHIVE_MS, BIN_MS, type BinnedSession, type SavedSession } from '../../../../../shared/protocol.js';
import { readdir } from 'node:fs/promises';
import { jsonFile, readJson } from '../../../../../shared/node/json.js';
import { claudeTranscript } from './chatMentions.js';
import { withoutKeys } from '../../../../../shared/util.js';
import { taskSessions } from '../../taskSessions.js';
export { isPacked, packedText } from './packed.js';
import { dropPacked, isPacked, listPacked, packedFolders, packedIds, unpack } from './packed.js';

// half: its messages are being deleted, so it can't come back.
type Entry = BinnedSession & { half?: true };
const store = jsonFile<Entry[]>(path.join(os.homedir(), '.mekk', 'bin.json'), []);

// When you took each chat back. Kept for the week in which it counts.
const restored = jsonFile<Record<string, number>>(path.join(os.homedir(), '.mekk', 'restored.json'), {});
export const restoredAt = () => restored.read();

// A chat you took back counts as used at that moment.
export const withRestored = <T extends SavedSession>(list: T[], at: Record<string, number>): T[] =>
  list.map((s) => (at[s.sessionId] > s.lastModified ? { ...s, lastModified: at[s.sessionId] } : s));

const endOf = (b: BinnedSession) => (b.unmerged || isPacked(b.sessionId) ? {} : { until: b.deletedAt + BIN_MS });

// The chats packed before now are in it too, without the sessions of build tasks.
export async function listBin(): Promise<BinnedSession[]> {
  const [bin, packed, hidden] = await Promise.all([store.read(), listPacked(), taskSessions()]);
  const has = new Set(bin.map((b) => b.sessionId));
  return [
    ...bin.map(({ half: _, ...b }) => ({ ...b, ...endOf(b) })),
    ...packed.filter((p) => !has.has(p.sessionId) && !hidden[p.sessionId]),
  ];
}

// Those with an entry of their own, so without the packed ones.
export const binEntries = () => store.read();

// Notes something on the entries of these chats. One without an entry gets one from `known`.
export const noteInBin = (ids: string[], patch: Partial<Entry>, known: BinnedSession[] = []) =>
  store.update((list) => {
    const missing = known.filter((k) => ids.includes(k.sessionId) && !list.some((b) => b.sessionId === k.sessionId));
    return [...list, ...missing].map((b) => (ids.includes(b.sessionId) ? { ...b, ...patch } : b));
  });

export const dropFromBin = (ids: string[]) =>
  store.update((list) =>
    list.some((b) => ids.includes(b.sessionId)) ? list.filter((b) => !ids.includes(b.sessionId)) : list,
  );

export const forgetRestored = (ids: string[]) => restored.update((all) => withoutKeys(all, ids));

// Without reading what the packed ones are.
export const binnedIds = async () => new Set([...(await store.read()).map((b) => b.sessionId), ...packedIds()]);

// The day an archived chat is deleted for good, null for a chat that is not archived.
export async function archivedAs(id: string): Promise<{ until?: number } | null> {
  if (isPacked(id)) return {};
  const entry = (await store.read()).find((b) => b.sessionId === id);
  return entry ? endOf(entry) : null;
}

// Gives the packed ones of these chats their messages back, to be read. They stay archived.
export async function readable(ids: string[]) {
  for (const id of ids) await unpack(id);
}

export const binChats = (chats: SavedSession[], now = Date.now()) =>
  store.update((list) => [
    ...list.filter((b) => !chats.some((s) => s.sessionId === b.sessionId)),
    ...chats.map(({ sessionId, title, cwd, lastModified }) => ({
      sessionId,
      title,
      cwd,
      lastModified,
      deletedAt: now,
    })),
  ]);

// The worktrees its subagents worked in.
export const helperWorktrees = async (id: string) => {
  const file = claudeTranscript(id);
  const dirs = [...(file ? [path.join(path.dirname(file), id)] : []), ...packedFolders(id)];
  const found = await Promise.all(
    dirs.map(async (d) => {
      const dir = path.join(d, 'subagents');
      const metas = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.meta.json'));
      return Promise.all(
        metas.map((f) => readJson<{ worktreePath?: string; worktreeBranch?: string } | null>(path.join(dir, f), null)),
      );
    }),
  );
  return found
    .flat()
    .flatMap((m) => (m?.worktreePath && m.worktreeBranch ? [{ path: m.worktreePath, branch: m.worktreeBranch }] : []));
};

// Every packed one is put back before anything is taken out of the bin, so a failure leaves all of them archived.
// undo: right after Archive, so the chat keeps the time it had and stands where it was.
export async function restoreSessions(ids: string[], undo = false) {
  const archived = await binnedIds();
  const mine = ids.filter((id) => archived.has(id));
  if (!mine.length) return;
  if ((await store.read()).some((b) => b.half && mine.includes(b.sessionId)))
    throw new Error('Part of this chat is deleted already');
  await readable(mine);
  const now = Date.now();
  if (!undo)
    await restored.update((all) => ({
      ...Object.fromEntries(Object.entries(all).filter(([, at]) => now - at < ARCHIVE_MS)),
      ...Object.fromEntries(mine.map((id) => [id, now])),
    }));
  await store.update((list) => list.filter((b) => !mine.includes(b.sessionId)));
  for (const id of mine) await dropPacked(id);
}
