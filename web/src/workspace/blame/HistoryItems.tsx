import { useEffect, useState } from 'react';
import { MenuItem } from '../../ui';
import { fetchGraph } from '../graph/gitApi';
import { githubFile } from '../graph/github';
import { openPreviousRevision } from '../graph/RevisionStep';
import { showHistory } from './blameStore';

// File or Folder History, for a file its last change and its GitHub page at the current branch (HEAD when detached) if origin is GitHub.
export function HistoryItems({ path, dir, onDone }: { path: string; dir?: boolean; onDone?: () => void }) {
  const [github, setGithub] = useState<string>();
  useEffect(() => {
    if (dir) return;
    let live = true;
    fetchGraph(0, 'current', undefined, 1).then(
      (g) => live && setGithub(githubFile(g.origin, g.head, path)),
      () => live && setGithub(undefined),
    );
    return () => {
      live = false;
    };
  }, [path, dir]);
  return (
    <>
      <MenuItem
        icon="history"
        onClick={() => {
          onDone?.();
          showHistory({ path, ...(dir && { dir }) });
        }}
      >
        {dir ? 'Open Folder History' : 'Open File History'}
      </MenuItem>
      {!dir && (
        <MenuItem
          icon="arrow-left"
          onClick={() => {
            onDone?.();
            openPreviousRevision(path);
          }}
        >
          Open Changes with Previous Revision
        </MenuItem>
      )}
      {github && (
        <MenuItem
          icon="github"
          onClick={() => {
            onDone?.();
            window.open(github, '_blank', 'noreferrer');
          }}
        >
          Open File on GitHub
        </MenuItem>
      )}
    </>
  );
}
