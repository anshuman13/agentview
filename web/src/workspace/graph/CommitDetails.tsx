import { useEffect, useState } from 'react';
import type { CommitFile, GitCommitDetail, GitFile } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { setUi } from '../../app/store';
import { Avatar, CopyButton, ListRow, Tooltip, cssVars } from '../../ui';
import { Counts } from '../../ui/code/DiffFiles';
import { FileIcon } from '../files/FileIcon';
import { fetchDetails } from './gitApi';

const STATUS: Record<string, string> = {
  M: 'Modified',
  A: 'Added',
  D: 'Deleted',
  R: 'Renamed',
  C: 'Copied',
  T: 'Type changed',
  U: 'Untracked',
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
}: {
  path: string;
  status: string;
  add?: number;
  del?: number;
  onOpen: () => void;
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
    />
  );
}

const openRev = (d: GitCommitDetail, f: CommitFile) =>
  setUi({
    openFile: f.path,
    openRev: { hash: d.hash, path: f.path, base: d.parents[0] ?? null, ...(f.from && { from: f.from }) },
    follow: false,
  });

// Below a picked commit: its full message, author, date and sha, then its files; a file opens its diff in the editor.
export function CommitDetails({ got, height }: { got: Details | null; height: number }) {
  const d = got?.detail;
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
            <div className="graph-details-subject">{subject}</div>
            {body && <div className="graph-details-body">{body}</div>}
            <div className="graph-details-meta">
              <Avatar name={d.author} size="sm" />
              <Tooltip text={d.email}>
                <span>{d.author}</span>
              </Tooltip>
              <span>{new Date(d.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
              <span className="graph-sha">{d.hash.slice(0, 7)}</span>
              <CopyButton toolbar text={d.hash} label="Copy SHA" />
            </div>
          </div>
          {d.files.map((f) => (
            <FileRow
              key={f.path}
              path={f.path}
              status={f.status}
              add={f.add}
              del={f.del}
              onOpen={() => openRev(d, f)}
            />
          ))}
          {!d.files.length && <div className="scm-note">No file changes</div>}
        </>
      )}
    </section>
  );
}

// Below Working Changes: the changed files; one opens its change against HEAD in the editor.
export function WorkDetails({ files, height }: { files: GitFile[]; height: number }) {
  return (
    <section className="graph-details" style={cssVars({ '--panel-h': `${height}px` })} aria-label="Working changes">
      {files.map((f) => (
        <FileRow
          key={`${f.staged ? 's' : 'w'}:${f.path}`}
          path={f.path}
          status={f.status === '?' ? 'U' : f.status}
          onOpen={() => setUi({ openFile: f.path, follow: false })}
        />
      ))}
    </section>
  );
}
