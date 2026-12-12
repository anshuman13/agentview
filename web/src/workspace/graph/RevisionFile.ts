import { useEffect, useState } from 'react';
import { errText } from '../../../../shared/util';
import { getState, type OpenRev, setUi } from '../../app/store';
import type { FileData } from '../Editor';
import type { CommitFile, GitRevFile } from '../../../../shared/protocol';
import { fileRequest } from '../fileApi';
import { api } from '../../app/store';
import { fetchRevFile, revBlobUrl } from './gitApi';

const NONE: GitRevFile = { exists: false, binary: false, content: '' };
const IMAGE = { content: '', original: '', image: true };

export const workingFile = (path: string): Promise<GitRevFile> =>
  fileRequest(path)
    .then((r) => r.json())
    .then((d: { content?: string; binary?: boolean; image?: boolean; error?: string }) => {
      if (d.error) throw new Error(d.error);
      return { exists: true, binary: !!d.binary, image: !!d.image, content: d.content ?? '' };
    });

// A changed image at a commit: the URL of each side that exists.
function revImages(rev: OpenRev, before: boolean, after: boolean): FileData {
  const now =
    rev.view === 'work' ? api(`/api/image?path=${encodeURIComponent(rev.path)}`) : revBlobUrl(rev.hash, rev.path);
  const then = before && rev.base ? revBlobUrl(rev.base, rev.from ?? rev.path) : null;
  return { ...IMAGE, path: rev.path, sides: { before: then, after: after ? now : null } };
}

// The file as it was in a commit and in its base, in the editor's FileData shape: content is the commit's side
// (the working file for view "work"); view "file" has no base, so original is the content itself.
export async function loadRevFile(rev: OpenRev): Promise<FileData> {
  if (rev.view === 'file') {
    const at = await fetchRevFile(rev.hash, rev.path);
    if (at.image) return { ...IMAGE, path: rev.path, sides: { before: null, after: revBlobUrl(rev.hash, rev.path) } };
    return { path: rev.path, content: at.content, original: at.content, binary: at.binary };
  }
  const [after, before] = await Promise.all([
    rev.view === 'work' ? workingFile(rev.path) : fetchRevFile(rev.hash, rev.path),
    rev.base ? fetchRevFile(rev.base, rev.from ?? rev.path) : NONE,
  ]);
  if (after.image || before.image) return revImages(rev, before.exists, after.exists);
  return { path: rev.path, content: after.content, original: before.content, binary: after.binary || before.binary };
}

export function useRevFile(rev: OpenRev | null) {
  const [file, setFile] = useState<{ rev: OpenRev; data: FileData } | null>(null);
  useEffect(() => {
    if (!rev) return;
    let live = true;
    loadRevFile(rev).then(
      (data) => live && setFile({ rev, data }),
      (err) => live && setFile({ rev, data: { path: rev.path, content: '', original: '', error: errText(err) } }),
    );
    return () => {
      live = false;
    };
  }, [rev]);
  return file && file.rev === rev ? file.data : null;
}

// The commit `dir` steps to from `hash` in a file's history (newest first): 1 is older, -1 newer; null at either end
// or when the hash is not in it.
export function stepHash(hashes: string[], hash: string, dir: 1 | -1): string | null {
  const at = hashes.indexOf(hash);
  if (at < 0) return null;
  return hashes[at + dir] ?? null;
}

// HEAD against the working file, the first step back from a file with uncommitted changes.
export const headRev = (path: string): OpenRev => ({
  hash: 'HEAD',
  path,
  base: 'HEAD',
  view: 'work',
  label: 'HEAD',
  log: path,
});
export const isHeadRev = (rev: OpenRev) => rev.hash === 'HEAD' && rev.view === 'work';

// Where Previous (1) or Next (-1) goes in a file's history (newest first) from the working file ('file'), from HEAD
// against it ('head') or from a commit: back from the file is 'head' when it has uncommitted changes, else the newest
// commit; forward from the newest commit or from 'head' is the file.
export function stepFrom(hashes: string[], at: string, dir: 1 | -1, changed = false): string | null {
  if (dir === 1) {
    if (at === 'file' && changed) return 'head';
    if (at === 'file' || at === 'head') return hashes[0] ?? null;
    return stepHash(hashes, at, 1);
  }
  if (at === 'file') return null;
  if (at === 'head' || at === hashes[0]) return 'file';
  return stepHash(hashes, at, -1);
}

// The shown file's row in the commit stepped to. Older: its path there is the shown commit's old path (`from` after a
// rename). Newer: the row that renamed the shown path away, else the one with the same path. Without a row the path
// stays.
export function stepFile(files: CommitFile[], rev: OpenRev, dir: 1 | -1): { path: string; from?: string } {
  const name = dir === 1 ? (rev.from ?? rev.path) : rev.path;
  const row =
    dir === 1
      ? files.find((f) => f.path === name)
      : (files.find((f) => f.from === name) ?? files.find((f) => f.path === name));
  return row ? { path: row.path, ...(row.from && { from: row.from }) } : { path: name };
}

// A staged file: HEAD against the index, read-only, titled `<name> (Index)`.
export const indexRev = (path: string): OpenRev => ({ hash: 'INDEX', path, base: 'HEAD', label: 'Index' });

// Loads the shown index diff again, after a change in it was unstaged.
export function reloadIndexRev() {
  const rev = getState().ui.openRev;
  if (rev?.hash === 'INDEX') setUi({ openRev: { ...rev } });
}
