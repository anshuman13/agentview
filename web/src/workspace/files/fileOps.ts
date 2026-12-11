import type { TsReply } from '../../../../shared/protocol';
import { getState, setUi } from '../../app/store';
import { bufferKey, buffersOf, getBuffer, moveBuffers, setBuffer } from '../editor/buffers';
import { closeFiles, getGroups, getTabs, movePaths, setTabs } from '../editor/tabs/tabStore';
import { movedPath, underPath } from '../editor/tabs/tabs';
import { isTsFile } from '../editor/ts/tsClient';
import { applyTsEdits, unopenedOf } from '../editor/ts/tsEdits';
import { FILES_CHANGED, postFs, readText } from '../fileApi';

const chat = () => getState().session.id;

export async function createEntry(path: string, dir: boolean) {
  await postFs('/api/fs/create', { path, dir });
  if (!dir) setUi({ openFile: path, follow: false });
}

// The import edits tsserver makes for a moved TypeScript file, with the unsaved text of open files.
async function importEdits(from: string, to: string) {
  const buffer = getBuffer(bufferKey(chat(), from));
  const text = buffer?.text ?? (await readText(from));
  const others = buffersOf(chat())
    .filter((b) => b.path !== from && isTsFile(b.path))
    .map((b) => ({ path: b.path, text: b.text }));
  const r = await postFs<TsReply>('/api/ts', { path: from, text, op: 'fileRename', name: to, others }).catch(
    () => null,
  );
  return r && 'edits' in r ? r.edits : [];
}

// Renames on disk; a TypeScript file's importers are updated like Rename Symbol, and tabs and unsaved text follow.
export async function renameEntry(from: string, to: string, dir: boolean) {
  const edits = !dir && isTsFile(from) && isTsFile(to) ? await importEdits(from, to) : [];
  if (edits.length) await applyTsEdits(edits, unopenedOf(edits));
  await postFs('/api/fs/rename', { from, to });
  moveBuffers(chat(), (p) => movedPath(p, from, to));
  movePaths(from, to);
  window.dispatchEvent(new Event(FILES_CHANGED));
  return edits.filter((f) => f.path !== from).length;
}

// The open tabs and unsaved files a delete of path takes with it.
export function openUnder(path: string) {
  const open = [...getTabs().files, ...getGroups().other.tabs.files].filter((p) => underPath(p, path));
  const dirty = buffersOf(chat())
    .map((b) => b.path)
    .filter((p) => underPath(p, path));
  return { open, dirty };
}

export async function deleteEntry(path: string) {
  const { open, dirty } = openUnder(path);
  await postFs<{ trashed: boolean }>('/api/fs/delete', { path });
  for (const p of dirty) setBuffer(bufferKey(chat(), p), null);
  closeFiles(open);
  const t = getTabs();
  setTabs({ ...t, closed: t.closed.filter((p) => !underPath(p, path)) });
}
