import { useEffect, useState } from 'react';
import { getState, type OpenRev, setUi } from '../../app/store';
import { IconButton, toast } from '../../ui';
import { addEditorCommands } from '../editor/commands';
import { fetchDetails, fetchFileLog } from './gitApi';
import { stepFile, stepHash } from './RevisionFile';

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

// Opens the older (1) or newer (-1) commit that touched the shown revision's file, as its diff against its parent.
async function step(dir: 1 | -1) {
  const rev = getState().ui.openRev;
  if (!rev || rev.view || rev.label) return false;
  const hash = stepHash(await fileLog(logPath(rev)), rev.hash, dir);
  if (!hash) return false;
  try {
    const d = await fetchDetails(hash);
    const file = stepFile(d.files, rev, dir);
    setUi({
      openFile: file.path,
      openRev: { hash: d.hash, base: d.parents[0] ?? null, log: logPath(rev), ...file },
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

addEditorCommands([
  { id: 'git:previousRevision', label: 'Git: Open Previous Revision', key: '', run: () => run(1) },
  { id: 'git:nextRevision', label: 'Git: Open Next Revision', key: '', run: () => run(-1) },
]);

// Toolbar buttons of a commit's file diff that step to the older or newer commit of the file.
export function RevisionStep({ rev }: { rev: OpenRev }) {
  const path = logPath(rev);
  const [log, setLog] = useState<{ path: string; hashes: string[] } | null>(null);
  useEffect(() => {
    let live = true;
    void fileLog(path, true).then((hashes) => live && setLog({ path, hashes }));
    return () => {
      live = false;
    };
  }, [path]);
  const hashes = log?.path === path ? log.hashes : [];
  return (
    <>
      <IconButton
        toolbar
        icon="arrow-left"
        label="Open Previous Revision"
        disabled={!stepHash(hashes, rev.hash, 1)}
        onClick={() => void step(1)}
      />
      <IconButton
        toolbar
        icon="arrow-right"
        label="Open Next Revision"
        disabled={!stepHash(hashes, rev.hash, -1)}
        onClick={() => void step(-1)}
      />
    </>
  );
}
