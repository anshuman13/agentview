import { useEffect, useState } from 'react';
import { errText } from '../../../../shared/util';
import type { OpenRev } from '../../app/store';
import type { FileData } from '../Editor';
import { fetchRevFile } from './gitApi';

const NONE = { exists: false, binary: false, content: '' };

// The file as it was in a commit and in its base, in the editor's FileData shape: content is the commit's side.
export async function loadRevFile(rev: OpenRev): Promise<FileData> {
  const [after, before] = await Promise.all([
    fetchRevFile(rev.hash, rev.path),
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
