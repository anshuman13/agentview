import { useEffect, useState } from 'react';
import { getState, setUi } from '../../app/store';
import { MenuItem, QuickPick, toast } from '../../ui';
import { createStore } from '../../ui/hooks/createStore';
import { addEditorCommands } from '../editor/commands';
import { fetchGraph, fetchRefs } from '../graph/gitApi';
import { githubFile } from '../graph/github';
import { openPreviousRevision } from '../graph/RevisionStep';
import { showHistory } from './blameStore';

type RefItem = { value: string; label: string; detail: string; hash: string };

// Open Changes with Branch or Tag...'s open quick pick: the file and every local branch, remote branch and tag.
const refPick = createStore<{ path: string; refs: RefItem[] } | null>(null);

function openWithRef(path: string) {
  setUi({ openFile: path, openRev: null, follow: false });
  fetchRefs().then(
    (r) =>
      refPick.set({
        path,
        refs: [
          ...r.branches.map((b) => ({ name: b.name, hash: b.hash, detail: 'Branch' })),
          ...r.remotes.flatMap((m) =>
            m.branches.map((b) => ({ name: `${m.name}/${b.name}`, hash: b.hash, detail: 'Remote branch' })),
          ),
          ...r.tags.map((t) => ({ name: t.name, hash: t.hash, detail: 'Tag' })),
        ].map((x) => ({ value: x.name, label: x.name, detail: x.detail, hash: x.hash })),
      }),
    () => toast('Could not list the branches and tags'),
  );
}

// Picking a ref opens the working file against the file at that ref; a file missing there shows as all added.
export function RefChangesPick() {
  const shown = refPick.use();
  if (!shown) return null;
  return (
    <QuickPick
      title={`Compare ${shown.path} with`}
      items={shown.refs}
      onPick={(name) => {
        refPick.set(null);
        const hash = shown.refs.find((r) => r.value === name)?.hash;
        if (!hash) return;
        setUi({
          openFile: shown.path,
          openRev: { hash, path: shown.path, base: hash, view: 'work', label: name },
          follow: false,
        });
      }}
      onClose={() => refPick.set(null)}
    />
  );
}

addEditorCommands([
  {
    id: 'git:changesWithRef',
    label: 'Git: Open Changes with Branch or Tag...',
    key: '',
    run: () => {
      const path = getState().ui.openFile;
      if (path) openWithRef(path);
      return !!path;
    },
  },
]);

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
      {!dir && (
        <MenuItem
          icon="git-compare"
          onClick={() => {
            onDone?.();
            openWithRef(path);
          }}
        >
          Open Changes with Branch or Tag...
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
