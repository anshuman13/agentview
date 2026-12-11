import { useEffect, useState } from 'react';
import { errText } from '../../../../shared/util';
import type { OpenRev } from '../../app/store';
import type { FileData } from '../Editor';
import type { GitRevFile } from '../../../../shared/protocol';
import { fileRequest } from '../fileApi';
import { fetchRevFile } from './gitApi';

const NONE = { exists: false, binary: false, content: '' };

const workingFile = (path: string): Promise<GitRevFile> =>
  fileRequest(path)
    .then((r) => r.json())
    .then((d: { content?: string; binary?: boolean; error?: string }) => {
      if (d.error) throw new Error(d.error);
      return { exists: true, binary: !!d.binary, content: d.content ?? '' };
    });

// The file as it was in a commit and in its base, in the editor's FileData shape: content is the commit's side
// (the working file for view "work"); view "file" has no base, so original is the content itself.
export async function loadRevFile(rev: OpenRev): Promise<FileData> {
  if (rev.view === 'file') {
    const at = await fetchRevFile(rev.hash, rev.path);
    return { path: rev.path, content: at.content, original: at.content, binary: at.binary };
  }
  const [after, before] = await Promise.all([
    rev.view === 'work' ? workingFile(rev.path) : fetchRevFile(rev.hash, rev.path),
    rev.base ? fetchRevFile(rev.base, rev.from ?? rev.path) : NONE,
  ]);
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
