import { Fragment, useCallback, useEffect, useState } from 'react';
import type { GitReflogEntry, GraphCommit } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { type ConfirmRequest, ListRow, MenuItem, MenuSeparator, SectionHeader } from '../../ui';
import { commitToOpen } from '../blame/blameStore';
import { CommitDetails, panelRows, useDetails } from '../graph/CommitDetails';
import { copy, resetHere } from '../graph/CommitMenu';
import { fetchReflog } from '../graph/gitApi';
import { age } from '../graph/GraphRow';

const ROW = 22;

type Run = (action: string, body: object) => Promise<boolean>;
type Props = { reload: string; loaded: GraphCommit[]; origin?: string; run: Run; ask: (r: ConfirmRequest) => void };

const branchHere = (e: GitReflogEntry, run: Run): ConfirmRequest => ({
  title: `Create branch at ${e.hash.slice(0, 7)}`,
  detail: e.action,
  action: 'Create branch',
  icon: 'git-branch',
  input: { value: '', placeholder: 'Branch name' },
  run: (name) => run('create-branch', { name, at: e.hash }),
});

// HEAD's reflog, folded and fetched on open, 100 entries a page. A row selects its commit in the graph when the graph
// has loaded it, else opens the commit's details below the row: the way back to a commit a rewrite or reset dropped.
export function Reflog({ reload, loaded, origin, run, ask }: Props) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<GitReflogEntry[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<string | null>(null);

  const load = useCallback(
    (skip: number) =>
      fetchReflog(skip).then(
        (r) => {
          setEntries((old) => [...(skip ? old : []), ...r.entries]);
          if (!skip) setPicked(null);
          setMore(r.more);
          setError('');
        },
        (err) => setError(errText(err)),
      ),
    [],
  );
  useEffect(() => {
    if (open && reload) void load(0);
  }, [open, reload, load]);

  const click = (e: GitReflogEntry) => {
    if (loaded.some((c) => c.hash === e.hash)) commitToOpen.set(e.hash);
    else setPicked(picked === e.selector ? null : e.selector);
  };
  const shownHash = entries.find((e) => e.selector === picked)?.hash ?? null;
  const got = useDetails(shownHash);

  return (
    <>
      <SectionHeader
        label="Reflog"
        count={open ? `${entries.length}${more ? '+' : ''}` : undefined}
        open={open}
        onToggle={() => setOpen(!open)}
      />
      {open && error && (
        <div className="scm-error" role="alert">
          {error}
        </div>
      )}
      {open && !error && !entries.length && <div className="scm-note">None</div>}
      {open &&
        entries.map((e) => (
          <Fragment key={e.selector}>
            <ListRow
              indent={1}
              icon="history"
              label={e.action}
              description={`${e.selector} · ${age(e.at)}`}
              trailing={<span className="graph-sha">{e.hash.slice(0, 7)}</span>}
              tip={`${e.hash.slice(0, 7)} ${e.action}`}
              aria-label={`Reflog ${e.selector}`}
              onClick={() => click(e)}
              menu={
                <>
                  <MenuItem icon="copy" onClick={() => copy(e.hash)}>
                    Copy SHA
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem icon="git-branch" onClick={() => ask(branchHere(e, run))}>
                    Create Branch Here...
                  </MenuItem>
                  <MenuItem icon="discard" onClick={() => ask(resetHere({ hash: e.hash, subject: e.action }, run))}>
                    Reset Current Branch to Here...
                  </MenuItem>
                </>
              }
            />
            {picked === e.selector && (
              <CommitDetails got={got} height={panelRows(e.hash, 0, got?.detail) * ROW} origin={origin} ask={ask} />
            )}
          </Fragment>
        ))}
      {open && more && (
        <ListRow className="graph-more" icon="ellipsis" label="Load more" onClick={() => void load(entries.length)} />
      )}
    </>
  );
}
