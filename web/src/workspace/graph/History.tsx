import { Fragment, useEffect, useRef, useState } from 'react';
import { setUi, useStore } from '../../app/store';
import { Confirm, type ConfirmRequest, IconButton, ListRow, RowList, SectionHeader } from '../../ui';
import { type HistoryTarget, commitToOpen, historyOf } from '../blame/blameStore';
import { useGit } from '../changes/gitStatus';
import { CommitDetails, panelRows, useDetails } from './CommitDetails';
import { CommitMenuItems, restoreFile } from './CommitMenu';
import { CommitRow } from './GraphRow';
import { headRev, isHeadRev } from './RevisionFile';
import { type GraphState, useGraph } from './useGraph';
import '../../styles/features/graph.css';

const ROW = 22;
const NO_AB = { ahead: 0, behind: 0 };

type Run = (action: string, body: object) => Promise<boolean>;
type Actions = {
  origin?: string;
  run: Run;
  onCompare: (hash: string) => void;
  onCompareWith: (hash: string) => void;
};

// "file.ts" for a file, "src/" for a folder, "file.ts:7" or "file.ts:7-9" for lines.
function titleOf(t: HistoryTarget) {
  const name = t.path.slice(t.path.lastIndexOf('/') + 1);
  if (t.dir) return `${name}/`;
  if (!t.start) return name;
  return t.end && t.end !== t.start ? `${name}:${t.start}-${t.end}` : `${name}:${t.start}`;
}

// The file's working changes, staged or not, as HEAD against the working file.
function Uncommitted({ path }: { path: string }) {
  const changed = useGit().status?.files.some((f) => f.path === path);
  const shown = useStore((s) => s.ui.openRev?.path === path && isHeadRev(s.ui.openRev));
  if (!changed) return null;
  return (
    <ListRow
      className="graph-uncommitted"
      icon="diff"
      label="Uncommitted changes"
      description="HEAD vs working tree"
      selected={shown}
      onClick={() => setUi({ openFile: path, openRev: headRev(path), follow: false })}
    />
  );
}

function Rows({ list, label, file, ...actions }: Actions & { list: GraphState; label: string; file?: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const details = useDetails(picked);
  return (
    <>
      <RowList label={label}>
        {list.error && (
          <div className="scm-error" role="alert">
            {list.error}
          </div>
        )}
        {file && <Uncommitted path={file} />}
        {list.loaded && !list.commits.length && !list.error && <div className="scm-note">No commits</div>}
        {list.commits.map((c) => (
          <Fragment key={c.hash}>
            <CommitRow
              commit={c}
              ab={NO_AB}
              showStats={false}
              selected={picked === c.hash}
              onClick={() => setPicked(picked === c.hash ? null : c.hash)}
              menu={<CommitMenuItems commit={c} ask={setAsk} {...actions} />}
            />
            {picked === c.hash && (
              <CommitDetails
                got={details}
                height={panelRows(picked, 0, details?.detail) * ROW}
                restore={(hash, path) => setAsk(restoreFile(hash, path, actions.run))}
                origin={actions.origin}
                ask={setAsk}
              />
            )}
          </Fragment>
        ))}
        {list.more && <ListRow className="graph-more" icon="ellipsis" label="Load more commits" onClick={list.next} />}
      </RowList>
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// The asked history, cleared when another file opens.
function useAsked(openFile?: string | null) {
  const asked = historyOf.use();
  const shown = useRef(openFile);
  useEffect(() => {
    if (shown.current === openFile) return;
    shown.current = openFile;
    historyOf.set(null);
  }, [openFile]);
  return asked;
}

const labelOf = (t: HistoryTarget, lines: string) => {
  if (lines) return 'Line history';
  return t.dir ? 'Folder history' : 'File history';
};

// File history of the open file, or the file, folder or lines a menu, the palette or a blame card asked for until
// another file opens. Rows act like graph rows: a click opens the commit's details, a file there its diff, the menu
// the commit actions.
export function History({ openFile, reload, ...actions }: Actions & { openFile?: string | null; reload: string }) {
  const asked = useAsked(openFile);
  const target = asked ?? (openFile ? { path: openFile } : null);
  const lines = target?.start ? `${target.start},${target.end ?? target.start}` : '';
  const list = useGraph(target ? reload : '', '', target?.path, lines);
  const [open, setOpen] = useState(true);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!asked) return;
    setOpen(true);
    box.current?.scrollIntoView({ block: 'nearest' });
  }, [asked]);
  if (!target) return null;
  const label = labelOf(target, lines);
  const other = asked && (lines || asked.path !== openFile);
  return (
    <section ref={box} className="graph graph-history" aria-label={label}>
      <SectionHeader
        label={label}
        meta={<span className="graph-history-of">{titleOf(target)}</span>}
        count={list.loaded ? list.commits.length : undefined}
        open={open}
        onToggle={() => setOpen(!open)}
        actions={
          other ? (
            <IconButton
              icon="close"
              label={openFile ? 'Show history of the open file' : 'Close history'}
              onClick={() => historyOf.set(null)}
            />
          ) : undefined
        }
      />
      {open && (
        <Rows
          key={`${target.path}:${lines}`}
          list={list}
          label={label}
          file={lines || target.dir ? undefined : target.path}
          {...actions}
        />
      )}
    </section>
  );
}

// The commit a blame card or a ref row asked for, with its details, until closed.
export function OpenedCommit({ ...actions }: Actions) {
  const hash = commitToOpen.use();
  const details = useDetails(hash);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hash) box.current?.scrollIntoView({ block: 'nearest' });
  }, [hash]);
  if (!hash) return null;
  return (
    <section ref={box} className="graph graph-history" aria-label="Commit">
      <SectionHeader
        label="Commit"
        meta={<span className="graph-history-of">{hash.slice(0, 7)}</span>}
        open
        onToggle={() => commitToOpen.set(null)}
        actions={<IconButton icon="close" label="Close commit" onClick={() => commitToOpen.set(null)} />}
      />
      <RowList label="Commit">
        <CommitDetails
          got={details}
          height={panelRows(hash, 0, details?.detail) * ROW}
          restore={(h, path) => setAsk(restoreFile(h, path, actions.run))}
          origin={actions.origin}
          ask={setAsk}
        />
      </RowList>
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </section>
  );
}
