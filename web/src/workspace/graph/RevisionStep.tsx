import { useEffect, useState } from 'react';
import { getState, type OpenRev, setUi } from '../../app/store';
import { IconButton, toast } from '../../ui';
import { addEditorCommands } from '../editor/commands';
import { fetchDetails, fetchFileLog, fetchRevFile } from './gitApi';
import { headRev, isHeadRev, stepFile, stepFrom, workingFile } from './RevisionFile';

const MAX_LOG = 1000;
const logs = new Map<string, Promise<string[]>>();

// A file's history as hashes, newest first, following renames; read again when a revision of it opens.
function fileLog(path: string, fresh = false) {
  const known = logs.get(path);
  if (known && !fresh) return known;
  const got = fetchFileLog(path, undefined, 0, MAX_LOG).then(
    (p) => p.commits.map((c) => c.hash),
    () => [],
  );
  logs.set(path, got);
  return got;
}

const logPath = (rev: OpenRev) => rev.log ?? rev.path;

// Whether the working file differs from HEAD.
const changedFromHead = (path: string) =>
  Promise.all([fetchRevFile('HEAD', path), workingFile(path)]).then(
    ([head, work]) => !head.exists || head.content !== work.content,
    () => false,
  );

// Where the shown file stands in its history: a commit's diff, HEAD against the working file, or the working file.
function position(): { path: string; at: string; rev?: OpenRev } | null {
  const { openRev: rev, openFile } = getState().ui;
  if (rev && rev.path === openFile) {
    if (isHeadRev(rev)) return { path: logPath(rev), at: 'head' };
    if (rev.view || rev.label) return null;
    return { path: logPath(rev), at: rev.hash, rev };
  }
  return openFile ? { path: openFile, at: 'file' } : null;
}

// Opens the older (1) or newer (-1) step of the shown file: a commit as its diff against its parent, HEAD against the
// working file, or the plain working file.
async function step(dir: 1 | -1) {
  const pos = position();
  if (!pos) return false;
  const changed = dir === 1 && pos.at === 'file' && (await changedFromHead(pos.path));
  const to = stepFrom(await fileLog(pos.path, pos.at === 'file'), pos.at, dir, changed);
  if (!to) return false;
  if (to === 'file') {
    setUi({ openFile: pos.path, openRev: null, follow: false });
    return true;
  }
  if (to === 'head') {
    setUi({ openFile: pos.path, openRev: headRev(pos.path), follow: false });
    return true;
  }
  try {
    const d = await fetchDetails(to);
    const file = stepFile(d.files, pos.rev ?? { hash: '', path: pos.path, base: null }, dir);
    setUi({
      openFile: file.path,
      openRev: { hash: d.hash, base: d.parents[0] ?? null, log: pos.path, ...file },
      follow: false,
    });
  } catch (e) {
    toast(`Could not open the revision: ${(e as Error).message}`);
  }
  return true;
}

const run = (dir: 1 | -1) => {
  void step(dir);
  return true;
};

// Opens a working file's last change: HEAD against it when it has uncommitted changes, else its newest commit's diff.
export function openPreviousRevision(path: string) {
  setUi({ openFile: path, openRev: null, follow: false });
  void step(1);
}

addEditorCommands([
  { id: 'git:previousRevision', label: 'Git: Open Previous Revision', key: '', run: () => run(1) },
  { id: 'git:nextRevision', label: 'Git: Open Next Revision', key: '', run: () => run(-1) },
]);

// Toolbar buttons that step to the older or newer commit of the shown file; a working file (no rev) has only Previous.
export function RevisionStep({ path, rev }: { path: string; rev?: OpenRev }) {
  const log = rev ? logPath(rev) : path;
  const at = !rev ? 'file' : isHeadRev(rev) ? 'head' : rev.hash;
  const [got, setGot] = useState<{ path: string; hashes: string[] } | null>(null);
  useEffect(() => {
    let live = true;
    void fileLog(log, true).then((hashes) => live && setGot({ path: log, hashes }));
    return () => {
      live = false;
    };
  }, [log]);
  const hashes = got?.path === log ? got.hashes : [];
  if (!rev && !hashes.length) return null;
  return (
    <>
      <IconButton
        toolbar
        icon="arrow-left"
        label="Open Previous Revision"
        disabled={!stepFrom(hashes, at, 1)}
        onClick={() => void step(1)}
      />
      {rev && (
        <IconButton
          toolbar
          icon="arrow-right"
          label="Open Next Revision"
          disabled={!stepFrom(hashes, at, -1)}
          onClick={() => void step(-1)}
        />
      )}
    </>
  );
}
