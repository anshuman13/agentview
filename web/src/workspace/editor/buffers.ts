import { createStore } from '../../ui/hooks/createStore';

// Unsaved editor text per chat and file, kept while other files are shown. mtime is the disk version the edit started
// from, so a save after the agent changed the file still meets the 409 conflict; from is the chat the file is read
// through (fileChat).
export type Buffer = { text: string; mtime?: number; from?: string };

const buffers = createStore<ReadonlyMap<string, Buffer>>(new Map());

export const bufferKey = (chat: string, path: string) => `${chat}\n${path}`;
export const getBuffer = (key: string) => buffers.get().get(key);
export const bufferKeys = () => [...buffers.get().keys()];
export const allBuffers = buffers.get;
export const onBuffersChange = buffers.subscribe;
export const editorsDirty = () => buffers.get().size > 0;
export const buffersOf = (chat: string) =>
  [...buffers.get()]
    .filter(([k]) => k.startsWith(`${chat}\n`))
    .map(([k, b]) => ({ path: k.slice(chat.length + 1), ...b }));
export const useDirty = (key: string) => buffers.use((m) => m.has(key));
const pathsOf = (keys: string, chat: string) =>
  keys
    .split('\t')
    .filter((k) => k.startsWith(`${chat}\n`))
    .map((k) => k.slice(chat.length + 1));
export const useDirtyPaths = (chat: string) =>
  pathsOf(
    buffers.use((m) => [...m.keys()].join('\t')),
    chat,
  );

export function setBuffer(key: string, buffer: Buffer | null) {
  const map = buffers.get();
  if (!buffer && !map.has(key)) return;
  const next = new Map(map);
  if (buffer) next.set(key, buffer);
  else next.delete(key);
  buffers.set(next);
}

// A renamed file's or folder's unsaved text follows it to the new path.
export function moveBuffers(chat: string, from: (path: string) => string) {
  const next = new Map<string, Buffer>();
  for (const [k, b] of buffers.get())
    next.set(k.startsWith(`${chat}\n`) ? bufferKey(chat, from(k.slice(chat.length + 1))) : k, b);
  buffers.set(next);
}
export const useBufferText = (key: string) => buffers.use((m) => m.get(key)?.text);
