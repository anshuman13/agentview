import { type ReactNode, useEffect, useState } from 'react';
import type { CommitFile, GitCommitDetail, GitFile } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { type OpenRev, setUi } from '../../app/store';
import {
  Avatar,
  type ConfirmRequest,
  CopyButton,
  IconButton,
  ListRow,
  MenuItem,
  MenuSeparator,
  ROW_CAP,
  ShowMore,
  Tooltip,
  cssVars,
  toast,
} from '../../ui';
import { copyText } from '../../ui/util';
import { historyOf } from '../blame/blameStore';
import { Counts } from '../../ui/code/DiffFiles';
import { FileIcon } from '../files/FileIcon';
import { openAll } from '../editor/tabs/tabStore';
import { fetchDetails } from './gitApi';
import { githubFile } from './github';
import { CoAuthors, Linked } from './GraphRow';

const STATUS: Record<string, string> = {
  M: 'Modified',
  A: 'Added',
  D: 'Deleted',
  R: 'Renamed',
  C: 'Copied',
  T: 'Type changed',
  U: 'Untracked',
  '?': 'Untracked',
};
// The panel's height in graph rows: the header takes four (six with a body), each file one, at most this many in all.
const MAX_ROWS = 14;
const HEAD_ROWS = 4;

type Details = { hash: string; detail?: GitCommitDetail; error?: string };

export function useDetails(hash: string | null) {
  const [got, setGot] = useState<Details | null>(null);
  useEffect(() => {
    if (!hash) return;
    let live = true;
    fetchDetails(hash).then(
      (detail) => live && setGot({ hash, detail }),
      (err) => live && setGot({ hash, error: errText(err) }),
    );
    return () => {
      live = false;
    };
  }, [hash]);
  return got?.hash === hash ? got : null;
}

// Rows the panel takes in the windowed graph, so the rows below it keep their place.
export const detailRows = (files: number, body: boolean) => Math.min(MAX_ROWS, HEAD_ROWS + (body ? 2 : 0) + files);
export const workRows = (files: number) => Math.min(MAX_ROWS, files);
export const panelRows = (picked: string | null, files: number, d?: GitCommitDetail) =>
  picked === 'work' ? workRows(files) : detailRows(d?.files.length ?? 0, !!d?.message.includes('\n'));

function FileRow({
  path,
  status,
  add,
  del,
  onOpen,
  menu,
}: {
  path: string;
  status: string;
  add?: number;
  del?: number;
  onOpen: () => void;
  menu: ReactNode;
}) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dir = path.slice(0, -name.length - 1);
  return (
    <ListRow
      className={`scm-file s-${status}`}
      indent={1}
      icon={<FileIcon name={name} />}
      label={name}
      description={dir || undefined}
      tip={path}
      aria-label={`${path}, ${STATUS[status] ?? status}`}
      trailing={
        <>
          {add !== undefined && <Counts a={add} d={del ?? 0} />}
          <Tooltip text={STATUS[status]}>
            <span className="scm-letter">{status}</span>
          </Tooltip>
        </>
      }
      onClick={onOpen}
      menu={menu}
    />
  );
}

// A stash's untracked file opens from its third parent with nothing to compare against.
const revOf = (d: GitCommitDetail, f: CommitFile): OpenRev =>
  f.status === '?'
    ? { hash: d.parents[2], path: f.path, base: null }
    : { hash: d.hash, path: f.path, base: d.parents[0] ?? null, ...(f.from && { from: f.from }) };
const openRev = (d: GitCommitDetail, f: CommitFile) => setUi({ openFile: f.path, openRev: revOf(d, f), follow: false });

// Open All Changes: every file in its own tab with the diff a row click opens; above MANY files it asks first.
const MANY = 10;
export function openAllChanges(files: { path: string; rev?: OpenRev }[], ask: (req: ConfirmRequest) => void) {
  if (files.length <= MANY) return openAll(files);
  ask({
    title: `Open  files?`,
    detail: 'Each changed file opens in its own editor tab.',
    action: 'Open All',
    icon: 'diff',
    neutral: true,
    run: async () => openAll(files),
  });
}
export const commitChanges = (d: GitCommitDetail) => d.files.map((f) => ({ path: f.path, rev: revOf(d, f) }));
const openFile = (path: string) => setUi({ openFile: path, follow: false });
export const copyPath = (path: string) =>
  copyText(path).then(
    () => toast('Copied'),
    () => toast('Could not copy'),
  );

// A file row's menu; the commit's own items need a commit, and a deleted file drops those that open it.
function FileMenu({
  path,
  deleted,
  open,
  d,
  restore,
  origin,
}: {
  path: string;
  deleted: boolean;
  open: () => void;
  d?: GitCommitDetail;
  restore?: (hash: string, path: string) => void;
  origin?: string;
}) {
  const github = d && !deleted ? githubFile(origin, d.hash, path) : undefined;
  const at = (view: 'work' | 'file') =>
    setUi({
      openFile: path,
      openRev: d && { hash: d.hash, path, base: view === 'work' ? d.hash : null, view },
      follow: false,
    });
  return (
    <>
      <MenuItem icon="diff" onClick={open}>
        Open Changes
      </MenuItem>
      {d && !deleted && (
        <>
          <MenuItem icon="git-compare" onClick={() => at('work')}>
            Open Changes with Working File
          </MenuItem>
          <MenuItem icon="git-commit" onClick={() => at('file')}>
            Open File at Revision
          </MenuItem>
        </>
      )}
      {!deleted && (
        <MenuItem icon="go-to-file" onClick={() => openFile(path)}>
          Open File
        </MenuItem>
      )}
      {d && restore && (
        <MenuItem icon="discard" onClick={() => restore(d.hash, path)}>
          Restore File at This Revision...
        </MenuItem>
      )}
      {github && (
        <MenuItem icon="github" onClick={() => window.open(github, '_blank', 'noreferrer')}>
          Open File on GitHub
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem icon="history" onClick={() => historyOf.set({ path })}>
        File History
      </MenuItem>
      <MenuItem icon="copy" onClick={() => void copyPath(path)}>
        Copy Path
      </MenuItem>
    </>
  );
}

// Below a picked commit: its full message, author, date and sha, then its files; a file opens its diff in the editor.
export function CommitDetails({
  got,
  height,
  restore,
  origin,
  ask,
}: {
  got: Details | null;
  height: number;
  ask: (req: ConfirmRequest) => void;
  restore?: (hash: string, path: string) => void;
  origin?: string;
}) {
  const d = got?.detail;
  const [limit, setLimit] = useState(ROW_CAP);
  const [subject, ...rest] = (d?.message ?? '').split('\n');
  const body = rest.join('\n').trim();
  return (
    <section className="graph-details" style={cssVars({ '--panel-h': `${height}px` })} aria-label="Commit details">
      {got?.error && (
        <div className="scm-error" role="alert">
          {got.error}
        </div>
      )}
      {d && (
        <>
          <div className="graph-details-top">
            <div className="graph-details-subject">
              <Linked text={subject} origin={origin} />
            </div>
            {body && (
              <div className="graph-details-body">
                <Linked text={body} origin={origin} />
              </div>
            )}
            <div className="graph-details-meta">
              <Avatar name={d.author} size="sm" />
              <Tooltip text={d.email}>
                <span>{d.author}</span>
              </Tooltip>
              <span className="graph-details-date">
                {new Date(d.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
              </span>
              <span className="graph-sha">{d.hash.slice(0, 7)}</span>
              <CopyButton toolbar text={d.hash} label="Copy SHA" />
              {d.files.length > 0 && (
                <IconButton
                  toolbar
                  icon="diff"
                  label="Open All Changes"
                  onClick={() => openAllChanges(commitChanges(d), ask)}
                />
              )}
            </div>
            <CoAuthors people={d.coAuthors} />
          </div>
          {d.files.slice(0, limit).map((f) => (
            <FileRow
              key={f.path}
              path={f.path}
              status={f.status}
              add={f.add}
              del={f.del}
              onOpen={() => openRev(d, f)}
              menu={
                <FileMenu
                  path={f.path}
                  deleted={f.status === 'D'}
                  open={() => openRev(d, f)}
                  d={f.status === '?' ? undefined : d}
                  restore={restore}
                  origin={origin}
                />
              }
            />
          ))}
          <MoreFiles more={d.files.length - limit} onMore={() => setLimit(limit + ROW_CAP)} />
          {!d.files.length && <div className="scm-note">No file changes</div>}
        </>
      )}
    </section>
  );
}

// Below Working Changes: the changed files; one opens its change against HEAD in the editor.
export function WorkDetails({ files, height }: { files: GitFile[]; height: number }) {
  const [limit, setLimit] = useState(ROW_CAP);
  return (
    <section className="graph-details" style={cssVars({ '--panel-h': `${height}px` })} aria-label="Working changes">
      {files.slice(0, limit).map((f) => (
        <FileRow
          key={`${f.staged ? 's' : 'w'}:${f.path}`}
          path={f.path}
          status={f.status === '?' ? 'U' : f.status}
          onOpen={() => openFile(f.path)}
          menu={<FileMenu path={f.path} deleted={f.status === 'D'} open={() => openFile(f.path)} />}
        />
      ))}
      <MoreFiles more={files.length - limit} onMore={() => setLimit(limit + ROW_CAP)} />
    </section>
  );
}

const MoreFiles = ({ more, onMore }: { more: number; onMore: () => void }) =>
  more > 0 && (
    <div className="scm-note">
      <ShowMore more={more} onClick={onMore} />
    </div>
  );
