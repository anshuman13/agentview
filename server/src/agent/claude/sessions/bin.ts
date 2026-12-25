import os from 'node:os';
import path from 'node:path';
import { deleteSession, getSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { ARCHIVE_MS, BIN_MS, type BinnedSession } from '../../../../../shared/protocol.js';
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { jsonFile, readJson } from '../../../../../shared/node/json.js';
import { projectDir } from './history.js';
import { claudeTranscript } from './chatMentions.js';
import { forgetThread } from '../../codex/threads.js';
import { codexArchive, isCodexId } from '../../codex/transcripts.js';
import { taskSessions } from '../../taskSessions.js';
import { dropPacked, isPacked, listPacked, packedIds, unpack } from './packed.js';

const store = jsonFile<BinnedSession[]>(path.join(os.homedir(), '.mekk', 'bin.json'), []);

// When you took each chat back. Kept for the week in which it counts.
const restored = jsonFile<Record<string, number>>(path.join(os.homedir(), '.mekk', 'restored.json'), {});
export const restoredAt = () => restored.read();

export const archiveTranscript = async (id: string) => {
  const file = claudeTranscript(id);
  if (!file) return false;
  const src = path.dirname(file);
  const dest = path.join(os.homedir(), '.mekk', 'transcripts', path.basename(src));
  await mkdir(dest, { recursive: true });
  await writeFile(path.join(dest, `${id}.jsonl.gz`), Bun.gzipSync(await readFile(file)));
  const folder = path.join(src, id);
  if (existsSync(folder)) {
    const to = path.join(dest, id);
    await rename(folder, to).catch(async () => {
      await cp(folder, to, { recursive: true });
      await rm(folder, { recursive: true, force: true });
    });
  }
  await rm(file);
  return true;
};

const kept = (now: number) =>
  store.update(async (list) => {
    const expired = list.filter((b) => now - b.deletedAt > BIN_MS);
    if (!expired.length) return list;
    for (const b of expired) await archiveTranscript(b.sessionId).catch(() => undefined);
    return list.filter((b) => !expired.includes(b));
  });

// The chats packed before now are in it too, without the sessions of build tasks.
export async function listBin(now = Date.now()): Promise<BinnedSession[]> {
  const bin = await kept(now);
  const [packed, hidden] = await Promise.all([listPacked(), taskSessions()]);
  const has = new Set(bin.map((b) => b.sessionId));
  return [
    ...bin.map((b) => ({ ...b, until: b.deletedAt + BIN_MS })),
    ...packed.filter((p) => !has.has(p.sessionId) && !hidden[p.sessionId]),
  ];
}

// Without reading what the packed ones are.
export const binnedIds = async () => new Set([...(await store.read()).map((b) => b.sessionId), ...packedIds()]);

// The day an archived chat is deleted for good, null for a chat that is not archived.
export async function archivedAs(id: string): Promise<{ until?: number } | null> {
  if (isPacked(id)) return {};
  const entry = (await store.read()).find((b) => b.sessionId === id);
  return entry ? { until: entry.deletedAt + BIN_MS } : null;
}

// Gives the packed ones of these chats their messages back, to be read. They stay archived.
export async function readable(ids: string[]) {
  for (const id of ids) await unpack(id);
}

export const removeSession = async (id: string, purge: boolean) => {
  const ours = await forgetThread(id);
  if (ours || isCodexId(id)) await codexArchive(id);
  if (ours) return { purged: true };
  let purged = true;
  await store.update(async (list) => {
    const info = await getSessionInfo(id);
    if (!info) return list.filter((b) => b.sessionId !== id);
    if (purge) {
      await deleteSession(id, { dir: info.cwd });
      return list.filter((b) => b.sessionId !== id);
    }
    purged = false;
    const entry = {
      sessionId: id,
      title: info.summary,
      cwd: info.cwd ?? '',
      lastModified: info.lastModified,
      deletedAt: Date.now(),
    };
    return [...list.filter((b) => b.sessionId !== id), entry];
  });
  return { purged };
};

export const helperWorktrees = async (id: string) => {
  const info = await getSessionInfo(id).catch(() => undefined);
  if (!info?.cwd) return [];
  const dir = path.join(projectDir(info.cwd), id, 'subagents');
  const metas = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.meta.json'));
  const all = await Promise.all(
    metas.map((f) => readJson<{ worktreePath?: string; worktreeBranch?: string } | null>(path.join(dir, f), null)),
  );
  return all.flatMap((m) =>
    m?.worktreePath && m.worktreeBranch ? [{ path: m.worktreePath, branch: m.worktreeBranch }] : [],
  );
};

export const emptyBin = async () => {
  await store.update(async (list) => {
    const failed: BinnedSession[] = [];
    for (const b of list) await deleteSession(b.sessionId, { dir: b.cwd }).catch(() => failed.push(b));
    return failed;
  });
};

// Every packed one is put back before anything is taken out of the bin, so a failure leaves all of them archived.
export async function restoreSessions(ids: string[]) {
  const archived = await binnedIds();
  const mine = ids.filter((id) => archived.has(id));
  if (!mine.length) return;
  await readable(mine);
  const now = Date.now();
  await restored.update((all) => ({
    ...Object.fromEntries(Object.entries(all).filter(([, at]) => now - at < ARCHIVE_MS)),
    ...Object.fromEntries(mine.map((id) => [id, now])),
  }));
  await store.update((list) => list.filter((b) => !mine.includes(b.sessionId)));
  for (const id of mine) await dropPacked(id);
}
