import path from 'node:path';
import type { SavedSession } from '../../../../shared/protocol.js';
import { jsonFile, readJsonSync } from '../../../../shared/node/json.js';
import { STATE_DIR } from '../../config.js';

// Codex keeps its threads in its own store; this is the list AgentView shows for them, with the folder each one ran in.
export type SavedThread = { cwd: string; summary: string; lastModified: number; path?: string };

const FILE = path.join(STATE_DIR, 'codex-chats.json');
const store = jsonFile<Record<string, SavedThread>>(FILE, {});

export const codexThread = async (id: string) => (await store.read())[id] ?? null;

// The rollout file Codex wrote the thread to, as recorded when the thread started or resumed.
export const codexTranscript = (id: string) => readJsonSync<Record<string, SavedThread>>(FILE, {})[id]?.path ?? null;

export const noteThread = (id: string, patch: Partial<SavedThread> & { cwd: string }) =>
  store.update((all) => ({
    ...all,
    [id]: { ...all[id], summary: all[id]?.summary ?? '', lastModified: Date.now(), ...patch },
  }));

export const forgetThread = async (id: string) => {
  let had = false;
  await store.update((all) => {
    had = id in all;
    if (!had) return all;
    const { [id]: _gone, ...rest } = all;
    return rest;
  });
  return had;
};

const savedOf = (sessionId: string, t: SavedThread): SavedSession => ({
  sessionId,
  title: t.summary,
  cwd: t.cwd,
  gitBranch: null,
  lastModified: t.lastModified,
  provider: 'codex',
});

export const codexSessions = async (): Promise<SavedSession[]> =>
  Object.entries(await store.read()).map(([id, t]) => savedOf(id, t));

export const codexInfo = async (id: string) => {
  const t = await codexThread(id);
  return t ? savedOf(id, t) : null;
};

export async function renameThread(id: string, title: string) {
  const t = await codexThread(id);
  if (!t) return false;
  await noteThread(id, { ...t, summary: title });
  return true;
}
