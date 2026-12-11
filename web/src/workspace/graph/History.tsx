import { Fragment, useEffect, useRef, useState } from 'react';
import { Confirm, type ConfirmRequest, IconButton, ListRow, RowList, SectionHeader } from '../../ui';
import { type HistoryTarget, historyOf } from '../blame/blameStore';
import { CommitDetails, panelRows, useDetails } from './CommitDetails';
import { CommitMenuItems, restoreFile } from './CommitMenu';
import { CommitRow } from './GraphRow';
import { type GraphState, useGraph } from './useGraph';

const ROW = 22;
const NO_AB = { ahead: 0, behind: 0 };

type Run = (action: string, body: object) => Promise<boolean>;
type Actions = {
  origin?: string;
  run: Run;
  onCompare: (hash: string) => void;
  onCompareWith: (hash: string) => void;
};

// The asked history while its file is the open one, else the open file's history.
function targetOf(asked: HistoryTarget | null, openFile?: string | null): HistoryTarget | null {
  if (asked && (!openFile || asked.path === openFile)) return asked;
  return openFile ? { path: openFile } : null;
}

// "file.ts" for a file, "file.ts:7" or "file.ts:7-9" for lines.
function titleOf(t: HistoryTarget) {
  const name = t.path.slice(t.path.lastIndexOf('/') + 1);
  if (!t.start) return name;
  return t.end && t.end !== t.start ? `${name}:${t.start}-${t.end}` : `${name}:${t.start}`;
}

function Rows({ list, label, ...actions }: Actions & { list: GraphState; label: string }) {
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

// File history of the open file, or Line history once the palette or a blame card asked for lines of it. Rows act
// like graph rows: a click opens the commit's details, a file there its diff, the menu the commit actions.
export function History({ openFile, reload, ...actions }: Actions & { openFile?: string | null; reload: string }) {
  const asked = historyOf.use();
  const target = targetOf(asked, openFile);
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
  const label = lines ? 'Line history' : 'File history';
  return (
    <section ref={box} className="graph graph-history" aria-label={label}>
      <SectionHeader
        label={label}
        meta={<span className="graph-history-of">{titleOf(target)}</span>}
        count={list.loaded ? list.commits.length : undefined}
        open={open}
        onToggle={() => setOpen(!open)}
        actions={
          lines ? <IconButton icon="close" label="Show file history" onClick={() => historyOf.set(null)} /> : undefined
        }
      />
      {open && <Rows key={`${target.path}:${lines}`} list={list} label={label} {...actions} />}
    </section>
  );
}
