import type { TsReply } from '../../../../shared/protocol';
import { getState, setUi } from '../../app/store';
import { bufferKey, buffersOf, getBuffer, moveBuffers, setBuffer } from '../editor/buffers';
import { dropPaths, movePaths } from '../editor/tabs/tabStore';
import { movedPath, underPath } from '../editor/tabs/tabs';
import { isTsFile } from '../editor/ts/tsClient';
import { applyTsEdits, unopenedOf } from '../editor/ts/tsEdits';
import { FILES_CHANGED, postFs, readText } from '../fileApi';

const chat = () => getState().session.id;

export async function createEntry(path: string, dir: boolean) {
  await postFs('/api/fs/create', { path, dir });
  if (!dir) setUi({ openFile: path, follow: false });
}

// The import edits tsserver makes for a moved TypeScript file or folder, with the unsaved text of open files.
async function importEdits(from: string, to: string, dir: boolean) {
  const text = dir ? '' : (getBuffer(bufferKey(chat(), from))?.text ?? (await readText(from)));
  const others = buffersOf(chat())
    .filter((b) => b.path !== from && isTsFile(b.path))
    .map((b) => ({ path: b.path, text: b.text }));
  const r = await postFs<TsReply>('/api/ts', { path: from, text, op: 'fileRename', name: to, others }).catch(
    () => null,
  );
  return r && 'edits' in r ? r.edits : [];
}

// Renames or moves on disk; importers of a TypeScript file or of the files in a folder are updated like Rename
// Symbol, and tabs and unsaved text follow.
export async function renameEntry(from: string, to: string, dir: boolean) {
  const edits = dir || (isTsFile(from) && isTsFile(to)) ? await importEdits(from, to, dir) : [];
  if (edits.length) await applyTsEdits(edits, unopenedOf(edits));
  await postFs('/api/fs/rename', { from, to });
  moveBuffers(chat(), (p) => movedPath(p, from, to));
  movePaths(from, to);
  window.dispatchEvent(new Event(FILES_CHANGED));
  return edits.filter((f) => !underPath(f.path, from)).length;
}

// The unsaved files a delete of path takes with it.
export const dirtyUnder = (path: string) =>
  buffersOf(chat())
    .map((b) => b.path)
    .filter((p) => underPath(p, path));

export async function deleteEntry(path: string) {
  const dirty = dirtyUnder(path);
  await postFs<{ trashed: boolean }>('/api/fs/delete', { path });
  for (const p of dirty) setBuffer(bufferKey(chat(), p), null);
  dropPaths((p) => underPath(p, path));
}
