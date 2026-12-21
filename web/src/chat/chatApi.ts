import { api, getState, notice } from '../app/store';
import { apiUrl, fetchJson, wsUrl } from '../app/api';
import type { SubChat } from './transcript/rows/subChatsLogic';
import type { ChatEvent, MemoryFile, RewindPreview, SpawnedBuild } from '../../../shared/protocol';
import { appendRule, removeRule } from '../../../shared/build/steering';
import { createTerm, listTerms } from '../workspace/terminal/termApi';
import { fileRequest } from '../workspace/fileApi';

async function terminalId(chat: string): Promise<string | null> {
  try {
    const listed = await listTerms(chat);
    if (!listed.ok) return null;
    const list: Array<{ id: string }> = await listed.json();
    let term = list.at(-1);
    if (!term) {
      const created = await createTerm(chat);
      if (!created.ok) return null;
      term = await created.json();
    }
    return term?.id ?? null;
  } catch {
    return null;
  }
}

export async function runInTerminal(cmd: string) {
  const id = await terminalId(getState().session.id);
  if (!id) return notice('Terminal unavailable');
  window.dispatchEvent(new CustomEvent('agentview:terminal', { detail: id }));
  const ws = new WebSocket(wsUrl(`term=${encodeURIComponent(id)}`));
  ws.onerror = () => notice('Terminal unavailable');
  ws.onopen = () => {
    ws.send(JSON.stringify({ t: 'i', d: `${cmd}\r` }));
    ws.close();
  };
}

export const fetchMemory = () => fetchJson<MemoryFile[]>(api('/api/memory'));

export const saveMemory = (path: string, text: string) =>
  fetchJson<{ previous: string }>(api('/api/memory/save'), {
    method: 'POST',
    body: JSON.stringify({ path, text }),
  }).then((r) => r.previous);

export type RemovedMemory = { raw: string; lines: string[] };

// Deletes a memory file and its MEMORY.md lines; resolves to both, for restoreMemory.
export const removeMemory = (path: string) =>
  fetchJson<RemovedMemory>(api('/api/memory/remove'), { method: 'POST', body: JSON.stringify({ path }) });

export const restoreMemory = (path: string, removed: RemovedMemory) =>
  fetchJson(api('/api/memory/restore'), { method: 'POST', body: JSON.stringify({ path, ...removed }) });

async function readRepoFile(file: string, chat?: string): Promise<{ text: string; mtime?: number }> {
  const r = await fileRequest(file, undefined, chat);
  if (!r.ok) throw new Error(await r.text());
  const d = (await r.json()) as { content?: string; mtime?: number };
  return { text: d.content ?? '', mtime: d.mtime };
}

async function writeRepoFile(file: string, text: string, mtime?: number, chat?: string) {
  const r = await fileRequest(file, { method: 'PUT', body: text }, chat, { mtime });
  if (!r.ok) throw new Error(await r.text());
}

export async function addRepoRule(file: string, text: string, chat?: string) {
  const before = await readRepoFile(file, chat);
  const next = appendRule(before.text, text);
  if (next === null) throw new Error('The rule is empty');
  await writeRepoFile(file, next, before.mtime, chat);
  return async () => {
    const now = await readRepoFile(file, chat);
    const left = removeRule(now.text, text);
    if (left !== null) await writeRepoFile(file, left, now.mtime, chat);
  };
}

// What a file rewind to before this prompt would change, without changing anything.
export const fetchRewindPreview = (id: string) =>
  fetchJson<RewindPreview>(api(`/api/rewind/preview?id=${encodeURIComponent(id)}`));

export const fetchSavedSessions = () => fetch(api('/api/sessions')).then((r) => r.json());

export const fetchSpawnedBuilds = (session: string) =>
  fetchJson<SpawnedBuild[]>(api(`/api/chat/spawned?session=${encodeURIComponent(session)}`));

export const fetchSubChats = (session: string) =>
  fetchJson<SubChat[]>(api(`/api/chat/subchats?session=${encodeURIComponent(session)}`));

export const fetchSubChatEvents = (session: string, before = '', limit = 150) =>
  fetchJson<{ events: ChatEvent[]; earlier?: number }>(
    api(
      `/api/chat/subchat-events?session=${encodeURIComponent(session)}&before=${encodeURIComponent(before)}&limit=${limit}`,
    ),
  );

export const fetchTextFile = (path: string) =>
  fetchJson<{ content: string }>(api(`/api/file?path=${encodeURIComponent(path)}`)).then((r) => r.content);

export const imageUrl = (path: string, chat?: string) => {
  const url = `/api/image?path=${encodeURIComponent(path)}`;
  return chat ? apiUrl(`${url}&chat=${encodeURIComponent(chat)}`) : api(url);
};

export const uploadPaste = (f: File) =>
  fetchJson<{ path: string }>(apiUrl(`/api/paste?name=${encodeURIComponent(f.name || 'pasted')}`), {
    method: 'POST',
    headers: { 'content-type': f.type || 'application/octet-stream' },
    body: f,
  });
