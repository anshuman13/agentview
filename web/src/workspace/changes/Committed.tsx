import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { errText } from '../../../../shared/util';
import { fetchBranchDiff, fetchBranches, fetchCommitDiff, type BranchDiff, type DiffFiles } from '../fileApi';
import {
  IconButton,
  ListRow,
  Loading,
  Menu,
  MenuItem,
  MenuSeparator,
  Pressable,
  QuickPick,
  ROW_CAP,
  SectionHeader,
  ShowMore,
  Tooltip,
} from '../../ui';
import { Icon } from '../../ui/Icon';
import { Counts, Patch, splitDiff } from '../../ui/code/DiffFiles';
import { FileIcon } from '../files/FileIcon';
import { toggled } from './diffView';
import { ago, save, stored } from '../../ui/util';
import { refresh } from './gitStatus';
import { HIDE_WS_KEY, SCOPE_KEY, type DiffScope } from './diffView';

// The branch each folder's Changes pane compares against, when not the default branch.
const BASES_KEY = 'agentview.compareBase';
const savedBase = (cwd: string): string | undefined => stored<Record<string, string>>(BASES_KEY, {})[cwd];
function saveBase(cwd: string, base: string | null) {
  const all = stored<Record<string, string>>(BASES_KEY, {});
  if (base) all[cwd] = base;
  else delete all[cwd];
  save(BASES_KEY, all);
}

// "Committed since <base>" opens a list of local and remote branches; the default branch clears the choice.
function BasePick({ base, onPick }: { base: string; onPick: (base: string | null) => void }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const [list, setList] = useState<{ branches: string[]; base: string } | null>(null);
  const open = (e: MouseEvent<HTMLButtonElement>) => {
    setAt(e.currentTarget.getBoundingClientRect());
    fetchBranches().then(setList, () => setList({ branches: [], base }));
  };
  return (
    <>
      <Tooltip text="Compare against another branch">
        <Pressable type="button" className="scm-base" aria-haspopup="dialog" onClick={open}>
          since {base}
          <Icon name="chevron-down" small />
        </Pressable>
      </Tooltip>
      {at && list && (
        <QuickPick
          anchor={at}
          title="Compare against"
          items={list.branches.map((b) => ({ value: b, label: b, detail: b === list.base ? 'default' : undefined }))}
          current={base}
          onPick={(b) => {
            setAt(null);
            onPick(b === list.base ? null : b);
          }}
          onClose={() => setAt(null)}
        />
      )}
    </>
  );
}

const patches = (d: DiffFiles) =>
  d.diff ? splitDiff(d.diff) : new Map(d.files.map((f) => [f.path, 'Diff too large to show']));

// The ⋯ menu beside the Committed header, like Claude.app's diff pane menu.
export type DiffOpts = {
  hideWs: boolean;
  onHideWs: (on: boolean) => void;
  scope?: DiffScope;
  onScope?: (s: DiffScope) => void;
};
function DiffMenu({ onFold, hideWs, onHideWs, scope, onScope }: DiffOpts & { onFold: (open: boolean) => void }) {
  const more = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <IconButton
        ref={more}
        icon="ellipsis"
        label="Diff options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <Menu trigger={more} onClose={close}>
          {onScope && (
            <>
              <MenuItem
                icon={scope === 'all' ? 'check' : 'blank'}
                aria-checked={scope === 'all'}
                onClick={() => {
                  close();
                  onScope('all');
                }}
              >
                All changes
              </MenuItem>
              <MenuItem
                icon={scope === 'uncommitted' ? 'check' : 'blank'}
                aria-checked={scope === 'uncommitted'}
                onClick={() => {
                  close();
                  onScope('uncommitted');
                }}
              >
                Uncommitted changes
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          <MenuItem
            icon="collapse-all"
            onClick={() => {
              close();
              onFold(false);
            }}
          >
            Collapse all files
          </MenuItem>
          <MenuItem
            icon="expand-all"
            onClick={() => {
              close();
              onFold(true);
            }}
          >
            Expand all files
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={hideWs ? 'check' : 'blank'}
            aria-checked={hideWs}
            onClick={() => {
              close();
              onHideWs(!hideWs);
            }}
          >
            Hide whitespace changes
          </MenuItem>
        </Menu>
      )}
    </>
  );
}

const DELETED = /^@@ -\S+ \+0,0 @@/;

// What the branch committed since it left the default branch, on the default branch itself what it has not pushed:
// a Commits section (a commit row picks that commit's files, loaded on their own) over a Files section whose rows
// open to their patch. With `onOpen` a file row opens in the editor instead (a deleted file still
// shows its patch).
export function Committed({
  branch,
  current,
  onBase,
  label,
  onOpen,
  ...opts
}: DiffOpts & {
  branch: BranchDiff;
  current?: string;
  onBase?: (base: string | null) => void;
  label?: string;
  onOpen?: (path: string) => void;
}) {
  const { hideWs } = opts;
  const commits = branch.commits ?? [];
  const [pick, setPick] = useState<string | null>(null);
  const [fold, setFold] = useState<{ open: boolean; n: number } | undefined>();
  const [one, setOne] = useState<{ hash: string; data: DiffFiles | null; error?: string } | null>(null);
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const [openFiles, setOpenFiles] = useState<ReadonlySet<string>>(new Set());
  const [limit, setLimit] = useState(ROW_CAP);
  // biome-ignore lint/correctness/useExhaustiveDependencies: drops a picked commit only when a new branch diff arrives
  useEffect(() => {
    if (pick && !commits.some((c) => c.hash === pick)) setPick(null);
  }, [branch]);
  useEffect(() => {
    if (!pick) return setOne(null);
    let live = true;
    setOne({ hash: pick, data: null });
    fetchCommitDiff(pick, hideWs).then(
      (data) => live && setOne({ hash: pick, data }),
      (err) => live && setOne({ hash: pick, data: null, error: errText(err) }),
    );
    return () => {
      live = false;
    };
  }, [pick, hideWs]);
  const shown = pick ? (one?.data ?? null) : branch;
  const diffs = useMemo(() => (shown ? patches(shown) : new Map<string, string>()), [shown]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Fold all and Unfold all apply on a click, not each time the files change
  useEffect(() => {
    if (fold) setOpenFiles(new Set(fold.open ? (shown?.files ?? []).map((f) => f.path) : []));
  }, [fold?.n]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes the open files when another commit is picked
  useEffect(() => setOpenFiles(new Set()), [pick]);
  const folded = (key: string) => shut.has(key);
  const fold1 = (key: string) => () => setShut(toggled(shut, key));
  const title =
    label ??
    (branch.scope === 'uncommitted' ? 'Uncommitted changes' : current === branch.base ? 'Not pushed' : 'Commits');
  const since =
    onBase && branch.scope !== 'uncommitted' && current !== branch.base ? (
      <BasePick base={branch.base} onPick={onBase} />
    ) : undefined;
  const menu = <DiffMenu onFold={(open) => setFold({ open, n: (fold?.n ?? 0) + 1 })} {...opts} />;
  return (
    <>
      {commits.length > 0 && (
        <>
          <SectionHeader
            label={title}
            meta={since}
            count={commits.length}
            open={!folded('commits')}
            onToggle={fold1('commits')}
          />
          {!folded('commits') && (
            <>
              {commits.length > 1 && (
                <ListRow
                  className="scm-commit-row"
                  indent={2}
                  icon="git-compare"
                  label="All changes"
                  description={`${commits.length} commits`}
                  selected={!pick}
                  onClick={() => setPick(null)}
                />
              )}
              {commits.map((c) => (
                <ListRow
                  key={c.hash}
                  className="scm-commit-row"
                  indent={2}
                  icon="git-commit"
                  label={c.subject}
                  description={
                    <>
                      <span className="scm-sha">{c.hash}</span> {ago(c.at)}
                    </>
                  }
                  selected={pick === c.hash}
                  onClick={() => setPick(pick === c.hash ? null : c.hash)}
                />
              ))}
            </>
          )}
        </>
      )}
      <SectionHeader
        label={commits.length ? 'Files' : title}
        meta={commits.length ? undefined : since}
        count={shown?.files.length ?? branch.files.length}
        open={!folded('files')}
        onToggle={fold1('files')}
        actions={menu}
      />
      {!folded('files') &&
        (shown ? (
          <>
            {shown.files.slice(0, limit).map((f) => {
              const name = f.path.slice(f.path.lastIndexOf('/') + 1);
              const on = openFiles.has(f.path);
              return (
                <div key={f.path} className="scm-file-diff">
                  <ListRow
                    expanded={on}
                    icon={<FileIcon name={name} />}
                    label={name}
                    description={f.path.includes('/') ? f.path.slice(0, -name.length - 1) : undefined}
                    tip={f.path}
                    trailing={<Counts a={f.additions} d={f.deletions} />}
                    onClick={() =>
                      onOpen && !DELETED.test(diffs.get(f.path) ?? '')
                        ? onOpen(f.path)
                        : setOpenFiles(toggled(openFiles, f.path))
                    }
                  />
                  {on && <Patch text={diffs.get(f.path)} />}
                </div>
              );
            })}
            {shown.files.length > limit && (
              <div className="scm-note">
                <ShowMore more={shown.files.length - limit} onClick={() => setLimit(limit + ROW_CAP)} />
              </div>
            )}
          </>
        ) : one?.error ? (
          <div className="scm-error" role="alert">
            {one.error}
          </div>
        ) : (
          <Loading text="Loading diff" />
        ))}
    </>
  );
}

// The committed diff below the tree: its base branch, scope and whitespace choice, per folder, and the loaded diff.
// Reload also refreshes the git status. A reply that lands after a newer request is dropped; a failed load keeps the diff shown.
export function useBranchDiff(cwd: string, id: string) {
  const [base, setBase] = useState(() => savedBase(cwd));
  const [hideWs, setHideWs] = useState(() => stored(HIDE_WS_KEY, false));
  const [scope, setScope] = useState<DiffScope>(() => stored(SCOPE_KEY, 'all'));
  const [branch, setBranch] = useState<BranchDiff | null>(null);
  const seq = useRef(0);
  const reload = () => {
    void refresh();
    const n = ++seq.current;
    fetchBranchDiff(base, hideWs, scope).then(
      (b) => n === seq.current && setBranch(b),
      () => {
        // The diff was cleared before this load, and refresh() above shows the request error.
      },
    );
  };
  useEffect(() => {
    setBase(savedBase(cwd));
  }, [cwd]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads when the chat or a diff option changes; reload reads them in that render
  useEffect(() => {
    setBranch(null);
    reload();
  }, [id, base, hideWs, scope]);
  const opts: DiffOpts = {
    hideWs,
    onHideWs: (on) => {
      save(HIDE_WS_KEY, on);
      setHideWs(on);
    },
    scope,
    onScope: (s) => {
      save(SCOPE_KEY, s);
      setScope(s);
    },
  };
  const pickBase = (b: string | null) => {
    saveBase(cwd, b);
    setBase(b ?? undefined);
  };
  return { branch, reload, opts, pickBase, shown: !!branch && (branch.files.length > 0 || !!base || scope !== 'all') };
}
